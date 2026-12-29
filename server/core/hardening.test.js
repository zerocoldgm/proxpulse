import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createServices } from '../services.js';
import { createAuth } from '../security/auth.js';
import { createApp } from '../app.js';
import { createStore } from '../lib/store.js';
import { createCrypto } from '../security/crypto.js';
import { createDiskRadar } from './disk-radar.js';
import { createSystemIssues } from './system-issues.js';
import { createSettings } from './settings.js';
import { createAlerts } from './alerts.js';
import { normalizeNodeCert } from '../collectors/normalize.js';
import { list as cleanList } from '../lib/clean.js';
import { isInQuietHours } from '../notify/index.js';
import { simulateFailures } from '../../shared/resilience.js';
import { totpCode } from '../security/totp.js';
import { sealBackup, openBackup } from './backup.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pp-hard-'));

async function startTestApp(dir, { password = 'AdminPasswordSuperSicura2026!' } = {}) {
  const config = {
    production: false,
    demoMode: false,
    dataDir: dir,
    appSecret: 'test-secret-key-32-chars-minimum-ok',
    allowIps: null,
    trustProxy: false,
    publicUrl: '',
    pollIntervalSec: 30,
    requestTimeoutMs: 2000,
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
      agentStaleMin: 3,
      guestBackupWarnHours: 48,
      guestBackupCritHours: 168,
      forecastDays: 14,
    },
    backup: { passphrase: '', keep: 7 },
  };
  const services = createServices({ config, startedAt: 0 });
  const auth = await createAuth({
    password,
    minPasswordLength: 12,
    sessionHours: 2,
    sessionIdleMinutes: 60,
    secureCookies: false,
    production: false,
    disabled: false,
    twoFactor: services.twoFactor,
  });
  const app = createApp({ auth, services });
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    services,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => server.close(r)),
  };
}

describe('Hardening P0 — 2FA rate limit & blocco esfiltrazione segreti su /test', () => {
  it('blocca con 429 dopo 5 codici 2FA errati anche con password sempre corretta', async () => {
    const dir = tmpDir();
    const { services, url, close } = await startTestApp(dir);
    try {
      const setup = services.twoFactor.beginSetup('admin');
      const validCode = totpCode(setup.secret);
      assert.equal(services.twoFactor.confirmSetup(validCode).ok, true);

      // 5 tentativi con password corretta ma codice 2FA errato
      for (let i = 0; i < 5; i++) {
        const res = await fetch(`${url}/api/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: 'AdminPasswordSuperSicura2026!', totp: '000000' }),
        });
        assert.equal(res.status, 401);
      }
      // Al 6° tentativo (anche con password valida!) deve scattare HTTP 429
      const blocked = await fetch(`${url}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'AdminPasswordSuperSicura2026!', totp: validCode }),
      });
      assert.equal(blocked.status, 429);
    } finally {
      await close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('impedisce di riutilizzare segreti salvati verso un host/URL diverso nei test', async () => {
    const dir = tmpDir();
    const { services, url, close } = await startTestApp(dir);
    try {
      const login = await fetch(`${url}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'AdminPasswordSuperSicura2026!' }),
      });
      assert.equal(login.status, 200);
      const cookie = login.headers.get('set-cookie').split(';')[0];

      // 1) Proxmox API server con segreto salvato
      const srv = services.servers.createServer({
        mode: 'api',
        type: 'pve',
        name: 'PVE',
        host: '10.0.0.10',
        port: 8006,
        tokenId: 'root@pam!pp',
        tokenSecret: 'super-secret-token-value',
        verifyTls: true,
        enabled: true,
      });
      const srvTest = await fetch(`${url}/api/servers/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          id: srv.id,
          type: 'pve',
          name: 'PVE',
          host: 'attacker.example.com',
          port: 443,
          tokenId: 'root@pam!pp',
          verifyTls: false,
        }),
      });
      assert.equal(srvTest.status, 400);

      // 2) SMTP con password salvata verso un altro host
      services.notifySettings.saveSettings({
        ...services.notifySettings.getSettings(),
        email: {
          enabled: true,
          host: 'smtp.azienda.it',
          port: 587,
          security: 'starttls',
          user: 'alert@azienda.it',
          password: 'smtp-secret-password',
          from: 'alert@azienda.it',
          to: 'admin@azienda.it',
        },
      });
      const smtpTest = await fetch(`${url}/api/notifications/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          channel: 'email',
          config: {
            host: 'attacker.example.com',
            port: 25,
            security: 'none',
            user: 'alert@azienda.it',
            from: 'alert@azienda.it',
            to: 'admin@azienda.it',
          },
        }),
      });
      assert.equal(smtpTest.status, 400);

      // 3) WebDAV con password salvata verso un altro origin
      services.offsite.saveOffsite({
        webdav: {
          enabled: true,
          url: 'https://storage.azienda.it/proxpulse/',
          user: 'davuser',
          password: 'dav-secret-password',
          keep: 10,
        },
        email: { enabled: false, everyDays: 7 },
      });
      const davTest = await fetch(`${url}/api/backup/offsite/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          webdav: {
            url: 'https://attacker.example.com/steal/',
            user: 'davuser',
            keep: 10,
          },
        }),
      });
      assert.equal(davTest.status, 400);
    } finally {
      await close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Hardening P1/P2 — stabilità, cifratura, normalizzazione e resilienza', () => {
  it('createServices non legge settings.json subito: store.open segnala file corrotto in modo pulito', () => {
    const dir = tmpDir();
    try {
      fs.writeFileSync(path.join(dir, 'settings.json'), '{CORROTTO');
      const services = createServices({
        config: {
          dataDir: dir,
          appSecret: 'abc',
          allowIps: null,
          demoMode: false,
          publicUrl: '',
          thresholds: { agentStaleMin: 3 },
          backup: { passphrase: '', keep: 7 },
        },
      });
      const errs = services.store.open();
      assert.ok(errs.some((e) => e.includes('settings.json')));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('disk-radar gestisce seriali chiave-prototipo (constructor, toString, __proto__) senza crash', () => {
    const dir = tmpDir();
    try {
      const store = createStore({ dir });
      const radar = createDiskRadar({ store });
      const res = radar.observe(
        { id: 's1', name: 'PVE', site: 'Milano' },
        {
          disks: [
            { node: 'pve1', devpath: '/dev/sda', serial: 'constructor', model: 'Test', health: 'PASSED' },
            { node: 'pve1', devpath: '/dev/sdb', serial: 'toString', model: 'Test', health: 'PASSED' },
            { node: 'pve1', devpath: '/dev/sdc', serial: '__proto__', model: 'Test', health: 'PASSED' },
          ],
          hwraid: [],
          pools: [],
        },
        { diskTempWarn: 55, diskTempCrit: 65, wearoutWarn: 20, wearoutCrit: 5 },
      );
      assert.equal(res.radar.summary.ok, 3);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('systemIssues.setSystemIssue non scrive su disco se nulla cambia (zero fsync inutili)', () => {
    const dir = tmpDir();
    try {
      const store = createStore({ dir });
      const settings = createSettings({ store });
      const alerts = createAlerts({ store, staleMin: 3, startedAt: 0 });
      const sys = createSystemIssues({ settings, alerts });
      const settingsFile = path.join(dir, 'settings.json');
      sys.setSystemIssue('vps-disk', null);
      assert.equal(fs.existsSync(settingsFile), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('clean.js:list rispetta max e normalizeNodeCert preserva i SAN del certificato TLS', () => {
    assert.equal(cleanList([{ a: 1 }, { a: 2 }, { a: 3 }], 2).length, 2);
    const cert = normalizeNodeCert('pve1', [
      {
        filename: 'pveproxy-ssl.pem',
        subject: '/CN=pve1.azienda.it',
        issuer: "/O=Let's Encrypt",
        notbefore: 1700000000,
        notafter: 1800000000,
        san: ['pve1.azienda.it', '10.0.0.10'],
      },
    ]);
    assert.deepEqual(cert.san, ['pve1.azienda.it', '10.0.0.10']);
  });

  it('AES-256-GCM rifiuta tag di autenticazione accorciati (< 16 byte)', () => {
    const dir = tmpDir();
    try {
      const c = createCrypto({ dataDir: dir, secret: 'chiave-test-lunga-32-caratteri!' });
      const enc = c.encrypt('segreto');
      const [v, iv, , data] = enc.split(':');
      const shortTag = Buffer.alloc(4).toString('base64');
      assert.throws(() => c.decrypt([v, iv, shortTag, data].join(':')));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('backup preserva guiUrl, bmcUrl e notes in export/restore', async () => {
    const dir = tmpDir();
    try {
      const store = createStore({ dir });
      const crypto = createCrypto({ dataDir: dir, secret: 'chiave-test-lunga-32-caratteri!' });
      const { createServers } = await import('./servers.js');
      const servers = createServers({ store, crypto });
      servers.createServer({
        mode: 'agent',
        type: 'pve',
        site: 'Milano',
        name: 'Cluster',
        guiUrl: 'https://pve.milano.it:8006',
        bmcUrl: 'https://idrac.milano.lan',
        notes: 'Rack A1',
      });
      const sealed = await sealBackup(
        { createdAt: new Date().toISOString(), servers: servers.exportServers() },
        'PassphraseSuperLunga1234!',
      );
      const opened = await openBackup(sealed, 'PassphraseSuperLunga1234!');
      assert.equal(opened.servers[0].guiUrl, 'https://pve.milano.it:8006');
      assert.equal(opened.servers[0].bmcUrl, 'https://idrac.milano.lan');
      assert.equal(opened.servers[0].notes, 'Rack A1');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fascia silenziosa usa sempre fuso Europe/Rome e multi-array RAID isola i dischi per array', () => {
    // 22:30 UTC in gennaio = 23:30 Europe/Rome -> dentro 23:00-07:00
    const rome2330 = new Date(Date.UTC(2026, 0, 15, 22, 30));
    assert.equal(isInQuietHours({ enabled: true, from: '23:00', to: '07:00' }, rome2330), true);

    // Due array RAID1 sullo stesso controller md (2 dischi ciascuno, NON 4 dischi per array!)
    const sim = simulateFailures(
      {
        type: 'pve',
        nodes: [{ name: 'pve1', online: true }],
        pools: [],
        disks: [],
        hwraid: [
          {
            node: 'pve1',
            arrays: [
              { controller: 'md', key: 'md0', name: 'md0', level: 'RAID1', health: 'ok' },
              { controller: 'md', key: 'md1', name: 'md1', level: 'RAID1', health: 'ok' },
            ],
            drives: [
              { controller: 'md', array: 'md0', slot: 'sda1', health: 'ok' },
              { controller: 'md', array: 'md0', slot: 'sdb1', health: 'ok' },
              { controller: 'md', array: 'md1', slot: 'sdc1', health: 'ok' },
              { controller: 'md', array: 'md1', slot: 'sdd1', health: 'ok' },
            ],
          },
        ],
      },
      { failedDiskIds: ['hw:pve1:md:sda1', 'hw:pve1:md:sdb1'] },
    );
    const md0 = sim.impacts.find((x) => x.name === 'md0');
    const md1 = sim.impacts.find((x) => x.name === 'md1');
    assert.equal(md0.status, 'data_loss');
    assert.equal(md1.status, 'safe');
    assert.equal(md1.remainingTolerance, 1);
  });

  it('GET /healthz risponde 200 OK senza cache anche con white list IP attiva che blocca /api/me', async () => {
    const dir = tmpDir();
    const { services, url, close } = await startTestApp(dir);
    try {
      // Attiva white list che esclude 127.0.0.1
      services.access.setEntries([{ ip: '203.0.113.7', label: 'Ufficio' }]);

      const blockedPanel = await fetch(`${url}/api/me`);
      assert.equal(blockedPanel.status, 403);

      const health = await fetch(`${url}/healthz`);
      assert.equal(health.status, 200);
      assert.equal(health.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await health.json(), { ok: true });
    } finally {
      await close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
