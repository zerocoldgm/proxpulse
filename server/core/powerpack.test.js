import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../lib/store.js';
import { createSettings } from './settings.js';
import { createSla } from './sla.js';
import { createAuditLog } from './audit.js';
import { createMaintenance, isScheduleActiveAt } from './maintenance.js';
import { readVpsHealth } from './vps-health.js';
import { buildDigestMessage } from '../notify/digest.js';
import { evaluate } from './health.js';
import { parseAgentReport } from '../agent/report.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pp-power-'));

describe('SLA & Uptime tracker (server-side)', () => {
  it('registra campioni e calcola uptime30d/90d + barre giornaliere', () => {
    const dir = tmpDir();
    try {
      const store = createStore({ dir });
      const sla = createSla({ store });
      const base = Date.UTC(2026, 5, 15, 10, 0, 0);
      sla.record('s1', { reachable: true, status: 'ok' }, base);
      sla.record('s1', { reachable: true, status: 'warning' }, base + 6 * 60 * 1000);
      sla.record('s1', { reachable: false, status: 'offline' }, base + 12 * 60 * 1000);
      // stesso slot da 5 min: ignorato
      sla.record('s1', { reachable: false, status: 'offline' }, base + 13 * 60 * 1000);

      const sum = sla.summary('s1', base + 15 * 60 * 1000);
      assert.equal(sum.days30.length, 30);
      assert.equal(sum.uptime30d, 66.67);
      assert.equal(sum.days30.at(-1).status, 'offline');

      sla.forget('s1');
      assert.equal(sla.summary('s1', base).uptime30d, null);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Finestre di manutenzione ricorrenti (con gestione mezzanotte)', () => {
  it('riconosce finestre normali e a cavallo della mezzanotte in Europe/Rome', () => {
    // 2026-06-14 è domenica; in estate Europe/Rome è UTC+2
    const sun0300Rome = Date.UTC(2026, 5, 14, 1, 0, 0); // 03:00 Rome
    const sun0600Rome = Date.UTC(2026, 5, 14, 4, 0, 0); // 06:00 Rome
    const normal = { days: [0], from: '02:00', to: '05:00', enabled: true };
    assert.equal(isScheduleActiveAt(normal, sun0300Rome), true);
    assert.equal(isScheduleActiveAt(normal, sun0600Rome), false);

    // A cavallo della mezzanotte: sabato 23:00 -> domenica 02:00
    const overnight = { days: [6], from: '23:00', to: '02:00', enabled: true };
    const sat2330Rome = Date.UTC(2026, 5, 13, 21, 30, 0);
    const sun0115Rome = Date.UTC(2026, 5, 13, 23, 15, 0);
    const sun0230Rome = Date.UTC(2026, 5, 14, 0, 30, 0);
    assert.equal(isScheduleActiveAt(overnight, sat2330Rome), true);
    assert.equal(isScheduleActiveAt(overnight, sun0115Rome), true);
    assert.equal(isScheduleActiveAt(overnight, sun0230Rome), false);
  });

  it('crea, valida, applica per sede e rimuove finestre ricorrenti', () => {
    const dir = tmpDir();
    try {
      const store = createStore({ dir });
      const settings = createSettings({ store });
      const fakeServers = { getServer: (id) => (id === 's-mi' ? { id: 's-mi', site: 'Milano' } : null) };
      const m = createMaintenance({ settings, servers: fakeServers });

      const created = m.addSchedule({
        label: 'Riavvii Milano',
        scope: 'site',
        target: 'Milano',
        days: [0],
        from: '02:00',
        to: '05:00',
      });
      assert.equal(m.listSchedules().length, 1);
      const sun0300Rome = Date.UTC(2026, 5, 14, 1, 0, 0);
      assert.equal(m.inMaintenance('s-mi', sun0300Rome), true);
      assert.equal(m.inMaintenance('s-other', sun0300Rome), false);
      assert.equal(m.removeSchedule(created.id), true);
      assert.equal(m.listSchedules().length, 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Audit Log, VPS Health & Weekly Digest', () => {
  it('salva e limita gli eventi del registro Audit', () => {
    const dir = tmpDir();
    try {
      const store = createStore({ dir });
      const audit = createAuditLog({ store });
      audit.record({ action: 'login_ok', detail: 'Accesso ok', ip: '::ffff:10.0.0.5', severity: 'info' });
      const rows = audit.list(10);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].ip, '10.0.0.5');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('legge salute VPS senza shell (RAM, uptime, Node)', () => {
    const dir = tmpDir();
    try {
      const vps = readVpsHealth(dir);
      assert.ok(vps.nodeVersion.startsWith('v'));
      assert.ok(vps.rssBytes > 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('compone il riepilogo settimanale esecutivo con uptime medio e salute', () => {
    const msg = buildDigestMessage({
      servers: [{ id: 's1', site: 'Milano', name: 'PVE', status: 'ok', reachable: true, issues: [] }],
      summary: {
        servers: { total: 1, online: 1, offline: 0 },
        disks: { total: 4, ok: 4, failed: 0 },
        raid: { total: 1, ok: 1, problems: 0 },
        certs: { expiring: 0 },
      },
      thresholds: {},
      slaById: { s1: { uptime30d: 99.95 } },
      publicUrl: 'https://panel.example.com',
    });
    assert.match(msg.subject, /99\.95%/);
    assert.match(msg.text, /REPORT SETTIMANALE/);
    assert.match(msg.text, /https:\/\/panel\.example\.com/);
  });
});

describe('Agent v16 parser & Health alerts (LVM-Thin, OOM, Core Services, Agent Perf)', () => {
  it('estrae agent_perf, lvm_thin, oom_status, core_services e genera alert critici', () => {
    const raw = [
      '===PP:meta===',
      'agent_version=16',
      'hostname=pve-test',
      'product=pve',
      '===PP:agent_perf===',
      'run_ms=320',
      'load1=0.75',
      'load_shed=0',
      'isolated=1',
      '===PP:lvm_thin===',
      'thin|pve|data|107374182400|64.0|93.5',
      '===PP:oom_status===',
      'oom_kill=2',
      '===PP:core_services===',
      'svc|pveproxy|active',
      'svc|corosync|failed',
    ].join('\n');

    const parsed = parseAgentReport(raw);
    assert.equal(parsed.agentVersion, 16);
    assert.equal(parsed.agentPerf.runMs, 320);
    assert.equal(parsed.agentPerf.isolated, true);
    assert.equal(parsed.lvmThin.length, 1);
    assert.equal(parsed.lvmThin[0].metaPct, 93.5);
    assert.equal(parsed.oomKills, 2);
    assert.equal(parsed.services.find((s) => s.name === 'corosync').state, 'failed');

    const { issues } = evaluate(
      {
        reachable: true,
        nodes: [{ name: 'pve-test', online: true }],
        disks: [],
        pools: [],
        storages: [],
        certs: [],
        lvmThin: [{ node: 'pve-test', vg: 'pve', lv: 'data', dataPct: 64, metaPct: 93.5 }],
        services: [{ node: 'pve-test', name: 'corosync', state: 'failed' }],
        oomEvents: [{ node: 'pve-test', delta: 2, total: 2 }],
      },
      { storageWarn: 80, storageCrit: 90, wearWarn: 20, wearCrit: 10 },
    );

    assert.ok(issues.some((i) => i.id?.startsWith('lvm-meta|') && i.severity === 'critical'));
    assert.ok(issues.some((i) => i.id?.startsWith('svc|') && i.severity === 'critical'));
    assert.ok(issues.some((i) => i.id?.startsWith('oom|') && i.severity === 'critical'));
  });
});
