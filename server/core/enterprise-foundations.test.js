import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { promisify } from 'node:util';
import { createServices } from '../services.js';
import { parseAllowList } from '../security/allow-ips.js';
import { createAuth } from '../security/auth.js';
import { createApp } from '../app.js';
import { openBackup, BackupError } from './backup.js';
import { evaluate, HEALTH_RULES } from './health.js';
import { effectiveThresholds, cleanTags } from './servers.js';
import { parseAgentReport, SECTION_PARSERS, runSectionParsers } from '../agent/report.js';
import { formatLogLine } from '../lib/log.js';

const scrypt = promisify(crypto.scrypt);

const BASE_CONFIG = (dataDir) => ({
  host: '127.0.0.1',
  port: 0,
  production: false,
  demoMode: false,
  dataDir,
  appSecret: 'test-app-secret-enterprise-foundations-2026',
  publicUrl: 'http://127.0.0.1',
  trustProxy: false,
  allowIps: parseAllowList(''),
  pollIntervalSec: 3600,
  requestTimeoutMs: 5000,
  auth: {
    password: 'Admin-Test-Password-2026!',
    passwordHash: '',
    sessionHours: 8,
    idleMinutes: 60,
    secureCookies: false,
  },
  thresholds: {
    storageWarn: 85,
    storageCrit: 95,
    wearoutWarn: 20,
    wearoutCrit: 5,
    diskTempWarn: 55,
    diskTempCrit: 65,
    certWarnDays: 30,
    certCritDays: 7,
    failedTaskHours: 24,
    agentStaleMin: 5,
    guestBackupWarnHours: 48,
    guestBackupCritHours: 168,
    forecastDays: 14,
  },
  backup: { passphrase: '', keep: 7 },
});

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-enterprise-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

async function withServer(services, auth, fn) {
  const app = createApp({ auth, services });
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = /** @type {import('node:net').AddressInfo} */ (srv.address());
  const base = `http://127.0.0.1:${port}`;
  try {
    return await fn(base);
  } finally {
    services.diagnostics?.stop?.();
    services.events?.closeAll?.();
    await new Promise((r) => srv.close(r));
  }
}

describe('Enterprise foundations: Backup v2 & v1 compat', () => {
  it('saves and restores thresholds, maintenance schedules, tags, thresholdOverrides, and CERT_* env keys', () =>
    withTempDir(async (dir) => {
      const s1 = createServices({ config: BASE_CONFIG(path.join(dir, 'src')), startedAt: 0 });
      s1.servers.createServer({
        mode: 'agent',
        type: 'pve',
        site: 'Milano',
        name: 'Cluster Prod',
        tags: ['Produzione', 'Critico', 'produzione'],
        thresholdOverrides: { diskTempWarn: 48, diskTempCrit: 58 },
        enabled: true,
      });
      s1.thresholds.save({ diskTempWarn: 50, diskTempCrit: 60, certWarnDays: 45, certCritDays: 14 });
      s1.maintenance.addSchedule({
        label: 'Domenica notte',
        scope: 'site',
        target: 'Milano',
        days: [0],
        from: '02:00',
        to: '05:00',
      });

      const pass = 'Passphrase-Super-Sicura-2026!';
      const raw = await s1.backups.createBackup(pass, {
        env: { CERT_WARN_DAYS: '45', CERT_CRIT_DAYS: '14', DOMAIN: 'mon.example.it' },
      });
      const parsed = await openBackup(raw, pass);
      assert.equal(parsed.version, 2);
      assert.equal(parsed.env.CERT_WARN_DAYS, '45');
      assert.equal(parsed.env.CERT_CRIT_DAYS, '14');
      assert.equal(parsed.thresholds.diskTempWarn, 50);
      assert.equal(parsed.maintenanceSchedules.length, 1);

      const s2 = createServices({ config: BASE_CONFIG(path.join(dir, 'dst')), startedAt: 0 });
      const restoredCount = s2.backups.applyBackup(parsed);
      assert.equal(restoredCount, 1);

      const srv = s2.servers.listServers()[0];
      assert.deepEqual(srv.tags, ['produzione', 'critico']);
      assert.deepEqual(srv.thresholdOverrides, { diskTempWarn: 48, diskTempCrit: 58 });
      assert.equal(s2.thresholds.get().diskTempWarn, 50);
      assert.equal(s2.thresholds.get().certWarnDays, 45);
      assert.equal(s2.maintenance.listSchedules().length, 1);
      assert.equal(s2.maintenance.listSchedules()[0].label, 'Domenica notte');

      s1.diagnostics.stop();
      s2.diagnostics.stop();
    }));

  it('remains 100% backwards-compatible with v1 backup files and rejects invalid v2 backups atomically', () =>
    withTempDir(async (dir) => {
      const pass = 'Passphrase-Compat-V1-2026!';
      const salt = crypto.randomBytes(16);
      const iv = crypto.randomBytes(12);
      const kdf = { name: 'scrypt', N: 2 ** 14, r: 8, p: 1 };
      const key = await scrypt(pass.normalize('NFKC'), salt, 32, { ...kdf, maxmem: 256 * kdf.N * kdf.r });
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from('proxpulse-backup:1'));
      const v1Payload = {
        createdAt: new Date().toISOString(),
        servers: [
          {
            id: crypto.randomUUID(),
            mode: 'agent',
            type: 'pve',
            site: 'Torino',
            name: 'PVE Vecchio',
            enabled: true,
          },
        ],
        env: {},
      };
      const enc = Buffer.concat([cipher.update(JSON.stringify(v1Payload), 'utf8'), cipher.final()]);
      const v1File = JSON.stringify({
        format: 'proxpulse-backup',
        version: 1,
        createdAt: v1Payload.createdAt,
        servers: 1,
        kdf: { ...kdf, salt: salt.toString('base64') },
        cipher: 'aes-256-gcm',
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        data: enc.toString('base64'),
      });

      const opened = await openBackup(v1File, pass);
      assert.equal(opened.version, 1);

      const svc = createServices({ config: BASE_CONFIG(dir), startedAt: 0 });
      assert.equal(svc.backups.applyBackup(opened), 1);
      assert.equal(svc.servers.listServers()[0].name, 'PVE Vecchio');

      // Atomic rejection: invalid thresholds MUST NOT overwrite existing servers!
      assert.throws(
        () =>
          svc.backups.applyBackup({
            servers: [
              {
                id: crypto.randomUUID(),
                mode: 'agent',
                type: 'pve',
                site: 'Roma',
                name: 'New',
                enabled: true,
              },
            ],
            thresholds: { diskTempWarn: 90, diskTempCrit: 50 }, // invalid: warn > crit
          }),
        BackupError,
      );
      assert.equal(svc.servers.listServers().length, 1);
      assert.equal(svc.servers.listServers()[0].name, 'PVE Vecchio');
      svc.diagnostics.stop();
    }));
});

describe('Enterprise foundations: Isolated Health Rules & Agent Parser Registries', () => {
  it('isolates crashing health rules so disk and RAID checks still execute', () => {
    assert.ok(HEALTH_RULES.length >= 8);
    const snap = {
      reachable: true,
      mode: 'agent',
      profile: 'full',
      nodes: [{ name: 'pve01', online: true }],
      disks: [{ node: 'pve01', devpath: '/dev/sda', model: 'Exos', health: 'FAILED', temp: 68 }],
      pools: [],
      storages: [],
      hwraid: [],
    };
    const crashingRule = {
      id: 'broken_plugin',
      run() {
        throw new Error('boom plugin');
      },
    };
    const res = evaluate(snap, BASE_CONFIG('').thresholds, { rules: [crashingRule, ...HEALTH_RULES] });
    assert.equal(res.status, 'critical');
    assert.ok(res.issues.some((i) => i.category === 'disk' && i.severity === 'critical'));
    assert.ok(res.issues.some((i) => i.id === 'rule-error|broken_plugin' && i.severity === 'info'));
  });

  it('isolates crashing section parsers in agent report parsing', () => {
    assert.ok(SECTION_PARSERS.length >= 9);
    const sections = new Map([
      ['ups', 'driver=nut\nups.status: OL\nbattery.charge: 100'],
      ['broken_sec', 'corrupted'],
    ]);
    const parsed = runSectionParsers(sections, {
      parsers: [
        ...SECTION_PARSERS,
        {
          field: 'brokenField',
          section: 'broken_sec',
          fallback: () => ({ safe: true }),
          parse() {
            throw new Error('bad payload');
          },
        },
      ],
    });
    assert.deepEqual(parsed.brokenField, { safe: true });
    assert.equal(parsed.ups.health, 'ok');

    // Malformed report text never throws
    const report = parseAgentReport(
      '===PP:meta===\nhostname=node1\nproduct=pve\n===PP:disk_smart===\n{{{invalid',
    );
    assert.equal(report.node, 'node1');
    assert.deepEqual(report.smart, Object.create(null));
  });
});

describe('Enterprise foundations: Tags & Per-Server Threshold Overrides', () => {
  it('normalizes tags and evaluates per-server threshold overrides independently from global defaults', () => {
    assert.deepEqual(cleanTags(['Prod!', '  CRITICO ', 'prod', 'Rack-A2']), ['prod', 'critico', 'rack-a2']);
    const globalT = BASE_CONFIG('').thresholds; // diskTempWarn 55, diskTempCrit 65
    const hotServer = { thresholdOverrides: { diskTempWarn: 48, diskTempCrit: 58 } };
    const snap = {
      reachable: true,
      mode: 'agent',
      profile: 'essential',
      nodes: [{ name: 'pve01', online: true }],
      disks: [{ node: 'pve01', devpath: '/dev/nvme0n1', model: 'Samsung', health: 'PASSED', temp: 52 }],
      pools: [],
      storages: [],
      hwraid: [],
    };
    assert.equal(evaluate(snap, effectiveThresholds(globalT, {})).status, 'ok');
    assert.equal(evaluate(snap, effectiveThresholds(globalT, hotServer)).status, 'warning');
  });
});

describe('Enterprise foundations: Diagnostics, Structured Logs, API v1 & Prometheus /metrics', () => {
  it('produces sanitized diagnostics without leaking secrets and formats JSON logs', () =>
    withTempDir(async (dir) => {
      const cfg = BASE_CONFIG(dir);
      const services = createServices({ config: cfg, startedAt: 0 });
      services.servers.createServer({
        mode: 'api',
        type: 'pve',
        site: 'SedeSegreta99',
        name: 'ServerSegreto99',
        host: '10.99.88.77',
        port: 8006,
        tokenId: 'monitor@pve!topsecret',
        tokenSecret: 'super-secret-token-value-123456',
        tags: ['produzione'],
        enabled: true,
      });

      const bundle = services.diagnostics.collect();
      const rawJson = JSON.stringify(bundle);
      assert.equal(bundle.sanitized, true);
      assert.equal(bundle.fleet.totalServers, 1);
      assert.equal(bundle.anonymousServers.length, 1);
      // Zero leak guarantee
      assert.ok(!rawJson.includes('SedeSegreta99'));
      assert.ok(!rawJson.includes('ServerSegreto99'));
      assert.ok(!rawJson.includes('10.99.88.77'));
      assert.ok(!rawJson.includes('super-secret-token-value-123456'));
      assert.ok(!rawJson.includes('Admin-Test-Password-2026'));

      const jsonLine = formatLogLine('INFO', ['hello', 'world'], { format: 'json' });
      const obj = JSON.parse(jsonLine);
      assert.equal(obj.level, 'info');
      assert.equal(obj.msg, 'hello world');
      assert.ok(obj.ts);
      services.diagnostics.stop();
    }));

  it('serves /api/v1/status and /metrics only with valid Bearer API key (even with IP whitelist active)', () =>
    withTempDir(async (dir) => {
      const cfg = { ...BASE_CONFIG(dir), allowIps: parseAllowList('203.0.113.55') }; // blocks 127.0.0.1 on panel!
      const services = createServices({ config: cfg, startedAt: 0 });
      const srv = services.servers.createServer({
        mode: 'agent',
        type: 'pve',
        site: 'Milano',
        name: 'Cluster Main',
        tags: ['produzione', 'critico'],
        enabled: true,
      });
      const reportText = [
        '===PP:meta===',
        'agent_version=16',
        'hostname=pve01',
        'product=pve',
        'pve=pve-manager/8.3.2',
        '===PP:api /version===',
        JSON.stringify({ version: '8.3.2', release: '8.3' }),
        '===PP:api /nodes===',
        JSON.stringify([
          { node: 'pve01', status: 'online', cpu: 0.2, maxcpu: 8, mem: 4e9, maxmem: 16e9, uptime: 9999 },
        ]),
        '===PP:api /nodes/pve01/disks/list===',
        JSON.stringify([{ devpath: '/dev/sda', model: 'Exos', health: 'PASSED', wearout: 90 }]),
        '===PP:disk_smart===',
        JSON.stringify([{ dev: '/dev/sda', temp: 41 }]),
        '===PP:api /nodes/pve01/storage===',
        JSON.stringify([{ storage: 'local', active: 1, enabled: 1, used: 20e9, total: 100e9, avail: 80e9 }]),
        '===PP:api /nodes/pve01/disks/zfs===',
        JSON.stringify([{ name: 'rpool', health: 'ONLINE', size: 100e9, alloc: 30e9 }]),
      ].join('\n');
      services.reports.storeReport(srv.id, parseAgentReport(reportText), new Date());
      await services.poller.pollOne(srv.id);

      const { key, item } = services.apiKeys.create({ label: 'Prometheus Test' });
      const auth = await createAuth({ ...cfg.auth, production: false, disabled: true });

      await withServer(services, auth, async (base) => {
        // Panel is blocked by IP whitelist
        assert.equal((await fetch(`${base}/api/me`)).status, 403);
        // Integration endpoints reject unauthenticated calls with 401
        assert.equal((await fetch(`${base}/api/v1/status`)).status, 401);
        assert.equal((await fetch(`${base}/metrics`)).status, 401);
        assert.equal(
          (await fetch(`${base}/metrics`, { headers: { Authorization: 'Bearer ppk_wrong' } })).status,
          401,
        );

        // Authenticated API v1 JSON works cleanly
        const stRes = await fetch(`${base}/api/v1/status`, {
          headers: { Authorization: `Bearer ${key}` },
        });
        assert.equal(stRes.status, 200);
        const stJson = await stRes.json();
        assert.equal(stJson.apiVersion, 1);
        assert.equal(stJson.servers.length, 1);
        assert.deepEqual(stJson.servers[0].tags, ['produzione', 'critico']);
        assert.equal(stJson.servers[0].disks.maxTempC, 41);

        // Authenticated Prometheus /metrics works cleanly
        const mRes = await fetch(`${base}/metrics`, {
          headers: { Authorization: `Bearer ${key}` },
        });
        assert.equal(mRes.status, 200);
        assert.ok(mRes.headers.get('content-type')?.includes('text/plain'));
        const text = await mRes.text();
        assert.ok(text.includes('proxpulse_up 1'));
        assert.ok(text.includes('proxpulse_server_up{'));
        assert.ok(text.includes('proxpulse_disk_temp_celsius{'));
        assert.ok(text.includes('41'));
        assert.ok(text.includes('proxpulse_raid_healthy{'));
        assert.ok(text.includes('proxpulse_storage_used_ratio{'));
        assert.ok(text.includes('proxpulse_alerts_active{'));

        // Revoking immediately locks out the key
        assert.equal(services.apiKeys.revoke(item.id), true);
        assert.equal(
          (await fetch(`${base}/metrics`, { headers: { Authorization: `Bearer ${key}` } })).status,
          401,
        );
      });
    }));
});
