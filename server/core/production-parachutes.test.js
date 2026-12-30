import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { testServices } from '../testing/services.js';
import { detectSiteOutages, correlateOutageEvents } from './site-outage.js';
import { BackupError } from './backup.js';
import { selectEvents } from '../notify/index.js';
import { validateTimeZone, localClockParts } from '../lib/time.js';
import { collectPve } from '../collectors/pve.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-parachutes-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

describe('Production parachutes: Site-wide outage correlation', () => {
  it('detects full-site outages only when >= 2 enabled servers in a site are all offline', () => {
    const snaps = [
      { id: '1', site: 'Milano', name: 'PVE 1', enabled: true, reachable: false, status: 'offline' },
      { id: '2', site: 'Milano', name: 'PBS 1', enabled: true, reachable: false, status: 'offline' },
      { id: '3', site: 'Roma', name: 'PVE 1', enabled: true, reachable: false, status: 'offline' },
      { id: '4', site: 'Roma', name: 'PBS 1', enabled: true, reachable: true, status: 'ok' },
      { id: '5', site: 'Napoli', name: 'Solo Uno', enabled: true, reachable: false, status: 'offline' },
    ];
    const outages = detectSiteOutages(snaps);
    assert.equal(outages.length, 1);
    assert.equal(outages[0].site, 'Milano');
    assert.equal(outages[0].count, 2);
    assert.deepEqual(outages[0].serverNames, ['PVE 1', 'PBS 1']);
  });

  it('collapses multiple same-site offline open/resolved events into one correlated event', () => {
    const now = '2026-12-29T10:00:00.000Z';
    const events = [
      {
        kind: 'open',
        severity: 'offline',
        id: 'offline',
        site: 'Milano',
        server: 'Milano · PVE 1',
        serverId: '1',
        tags: ['produzione'],
        message: 'Server offline',
        firstSeen: now,
        at: now,
      },
      {
        kind: 'open',
        severity: 'offline',
        id: 'offline',
        site: 'Milano',
        server: 'Milano · PBS',
        serverId: '2',
        tags: ['backup'],
        message: 'Server offline',
        firstSeen: now,
        at: now,
      },
      {
        kind: 'open',
        severity: 'warning',
        id: 'disk-temp|n1|/dev/sda',
        site: 'Roma',
        server: 'Roma · Lab',
        serverId: '3',
        message: 'Temperatura disco alta',
        firstSeen: now,
        at: now,
      },
    ];
    const correlated = correlateOutageEvents(events, {
      siteOutages: [{ site: 'Milano', count: 2, serverIds: ['1', '2'], serverNames: ['PVE 1', 'PBS'] }],
    });
    assert.equal(correlated.length, 2);
    const siteEv = correlated.find((e) => e.category === 'site');
    assert.ok(siteEv);
    assert.equal(siteEv.correlatedCount, 2);
    assert.match(siteEv.message, /Connessione sede Milano assente/);

    const resolved = correlateOutageEvents(
      events.slice(0, 2).map((e) => ({ ...e, kind: 'resolved' })),
      {},
    );
    assert.equal(resolved.length, 1);
    assert.equal(resolved[0].kind, 'resolved');
    assert.match(resolved[0].message, /Connessione sede Milano ripristinata/);
  });
});

describe('Production parachutes: Automatic Backup Drill verification', () => {
  it('automatically decrypts & verifies every auto-backup and catches corruption on disk', () =>
    withTempDir(async (dir) => {
      const pass = 'Passphrase-Backup-Drill-2026!';
      const svc = testServices({ dataDir: dir, backup: { passphrase: pass, keep: 3 } });
      svc.servers.createServer({
        mode: 'agent',
        type: 'pve',
        site: 'Milano',
        name: 'Cluster Prod',
        enabled: true,
      });

      const res = await svc.backups.runAutoBackup({ force: true });
      assert.ok(res?.name);
      assert.equal(res.verification?.ok, true);
      assert.equal(res.verification?.servers, 1);
      assert.equal(res.verification?.version, 2);

      const st = svc.backups.autoBackupStatus();
      assert.equal(st.count, 1);
      assert.equal(st.verification?.ok, true);

      // Corrupt the encrypted file on disk and re-verify: must fail & raise critical system issue
      const file = svc.backups.backupFilePath(res.name);
      fs.writeFileSync(file, '{"format":"proxpulse-backup","version":2,"data":"corrupted"}');
      await assert.rejects(() => svc.backups.verifyBackupFile(res.name), BackupError);
      assert.equal(svc.backups.autoBackupStatus().verification?.ok, false);
      const issues = svc.systemIssues.trackSystemIssues();
      assert.ok(issues.some((i) => i.severity === 'critical' && /Verifica integrità/.test(i.message)));
      svc.diagnostics.stop();
    }));
});

describe('Production parachutes: Notification mute filters, APP_TIMEZONE & reset-2fa CLI', () => {
  it('silences notifications by mutedTags or mutedSites while passing other servers', () => {
    const events = [
      { kind: 'open', severity: 'critical', site: 'Milano', tags: ['produzione'], message: 'Disco guasto' },
      { kind: 'open', severity: 'critical', site: 'Roma', tags: ['lab'], message: 'Disco lab' },
      { kind: 'open', severity: 'critical', site: 'Filiale Test', tags: [], message: 'Offline test' },
    ];
    const selected = selectEvents(events, {
      warnings: true,
      resolved: true,
      mutedTags: ['lab'],
      mutedSites: ['filiale test'],
    });
    assert.equal(selected.length, 1);
    assert.equal(selected[0].site, 'Milano');
  });

  it('validates IANA timezones cleanly and parses local clock parts', () => {
    assert.equal(validateTimeZone(''), 'Europe/Rome');
    assert.equal(validateTimeZone('UTC'), 'UTC');
    assert.throws(() => validateTimeZone('Mars/Olympus'), /APP_TIMEZONE/);
    const utc = localClockParts(new Date('2026-06-15T14:30:00Z'), 'UTC');
    assert.equal(utc.hour, 14);
    assert.equal(utc.minute, 30);
    assert.equal(utc.dateTag, '2026-06-15');
  });

  it('emergency CLI reset-2fa.js disables 2FA cleanly and records an audit event', () =>
    withTempDir(async (dir) => {
      const svc = testServices({ dataDir: dir });
      // Enable 2FA directly through setup + valid TOTP
      const setup = svc.twoFactor.beginSetup('admin');
      const { totpCode } = await import('../security/totp.js');
      const ok = svc.twoFactor.confirmSetup(totpCode(setup.secret));
      assert.equal(ok.ok, true);
      svc.store.flush();
      svc.diagnostics.stop();

      const cli = path.join(ROOT, 'server/cli/reset-2fa.js');
      const env = { ...process.env, DATA_DIR: dir, APP_SECRET: svc.config.appSecret };
      const stOut = execFileSync(process.execPath, [cli, 'status'], { env, encoding: 'utf8' });
      assert.match(stOut, /2FA attivo/);

      const disOut = execFileSync(process.execPath, [cli, 'disable'], { env, encoding: 'utf8' });
      assert.match(disOut, /2FA disattivato con successo/);

      const after = testServices({ dataDir: dir, appSecret: svc.config.appSecret });
      assert.equal(after.twoFactor.isEnabled(), false);
      assert.ok(after.audit.list(10).some((e) => e.action === '2fa_disabled_cli'));
      after.diagnostics.stop();
    }));

  it('collectPve ignores empty /cluster/ceph/status objects (no false Ceph UNKNOWN alarm)', async () => {
    const fakeApi = {
      async get(p) {
        if (p === '/version') return { version: '8.3.2' };
        if (p === '/nodes')
          return [{ node: 'pve1', status: 'online', cpu: 0.1, maxcpu: 8, mem: 1e9, maxmem: 8e9 }];
        if (p === '/cluster/ceph/status') return {};
        return [];
      },
    };
    const data = await collectPve({ name: 'Test' }, { api: fakeApi });
    assert.equal(data.ceph, null);
  });
});
