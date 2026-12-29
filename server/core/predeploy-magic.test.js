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
import { createAlerts } from './alerts.js';
import { createMetrics, samplesFrom } from './metrics.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pp-magic-'));

async function startApp(dir, { password = 'AdminPasswordSuperSicura2026!' } = {}) {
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
      flappingChecks: 2,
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
    viewerTokens: services.viewerTokens,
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

describe('Pre-Deploy Magic — TV Kiosk, Sola Lettura per Sede, ETag 304, Trend e Anti-Flapping', () => {
  it('TV Wallboard Kiosk e Tecnico Sola Lettura (per sede): RBAC stretto, bypass whitelist e revoca immediata', async () => {
    const dir = tmpDir();
    const { services, url, close } = await startApp(dir);
    try {
      const milano = services.servers.createServer({
        mode: 'agent',
        type: 'pve',
        site: 'Milano',
        name: 'PVE Milano',
      });
      const roma = services.servers.createServer({
        mode: 'agent',
        type: 'pve',
        site: 'Roma',
        name: 'PVE Roma',
      });

      // Attiva white list IP che esclude 127.0.0.1 (simula dispositivo esterno/TV)
      services.access.setEntries([{ ip: '203.0.113.7', label: 'Ufficio' }]);
      assert.equal((await fetch(`${url}/api/me`)).status, 403);

      // 1) Token TV Wallboard
      const tv = services.viewerTokens.create({ scope: 'wallboard', label: 'TV Ufficio' });
      const tvEnter = await fetch(`${url}/tv/${tv.token}`, { redirect: 'manual' });
      assert.equal(tvEnter.status, 303);
      assert.equal(tvEnter.headers.get('location'), '/wallboard');
      const tvCookie = tvEnter.headers.get('set-cookie').split(';')[0];

      const tvMe = await (await fetch(`${url}/api/me`, { headers: { Cookie: tvCookie } })).json();
      assert.equal(tvMe.authenticated, true);
      assert.equal(tvMe.role, 'wallboard');

      const tvOv = await fetch(`${url}/api/overview`, { headers: { Cookie: tvCookie } });
      assert.equal(tvOv.status, 200);
      // TV Kiosk NON può leggere API admin o dettagli/avvisi o modificare nulla
      assert.equal((await fetch(`${url}/api/alerts`, { headers: { Cookie: tvCookie } })).status, 403);
      assert.equal((await fetch(`${url}/api/access`, { headers: { Cookie: tvCookie } })).status, 403);
      assert.equal((await fetch(`${url}/api/thresholds`, { headers: { Cookie: tvCookie } })).status, 403);
      assert.equal(
        (
          await fetch(`${url}/api/servers`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: tvCookie },
            body: JSON.stringify({ mode: 'agent', type: 'pve', name: 'Hack' }),
          })
        ).status,
        403,
      );

      // 2) Token Tecnico Sola Lettura limitato alla sola sede "Milano"
      const tech = services.viewerTokens.create({
        scope: 'readonly',
        label: 'Tecnico MI',
        site: 'Milano',
      });
      const techEnter = await fetch(`${url}/vista/${tech.token}`, { redirect: 'manual' });
      assert.equal(techEnter.status, 303);
      assert.equal(techEnter.headers.get('location'), '/');
      const techCookie = techEnter.headers.get('set-cookie').split(';')[0];

      const techOv = await (await fetch(`${url}/api/overview`, { headers: { Cookie: techCookie } })).json();
      assert.equal(techOv.servers.length, 1);
      assert.equal(techOv.servers[0].id, milano.id);

      // Può leggere Milano e le sue metriche, ma Roma è invisibile (404) e le rotte admin danno 403
      assert.equal(
        (await fetch(`${url}/api/servers/${milano.id}`, { headers: { Cookie: techCookie } })).status,
        200,
      );
      assert.equal(
        (await fetch(`${url}/api/servers/${milano.id}/metrics`, { headers: { Cookie: techCookie } })).status,
        200,
      );
      assert.equal(
        (await fetch(`${url}/api/servers/${roma.id}`, { headers: { Cookie: techCookie } })).status,
        404,
      );
      assert.equal(
        (await fetch(`${url}/api/servers/${milano.id}/agent`, { headers: { Cookie: techCookie } })).status,
        403,
      );
      assert.equal((await fetch(`${url}/api/agents`, { headers: { Cookie: techCookie } })).status, 403);

      // 3) Revoca immediata: al prossimo giro il cookie viene subito respinto
      assert.equal(services.viewerTokens.revoke(tech.item.id), true);
      assert.equal((await fetch(`${url}/api/overview`, { headers: { Cookie: techCookie } })).status, 403);
    } finally {
      await close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('GET /api/overview restituisce ETag e risponde 304 Not Modified quando nulla è cambiato', async () => {
    const dir = tmpDir();
    const { url, close } = await startApp(dir);
    try {
      const login = await fetch(`${url}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'AdminPasswordSuperSicura2026!' }),
      });
      const cookie = login.headers.get('set-cookie').split(';')[0];

      const first = await fetch(`${url}/api/overview`, { headers: { Cookie: cookie } });
      assert.equal(first.status, 200);
      const etag = first.headers.get('etag');
      assert.match(etag || '', /^W\/"[a-f0-9]{20}"$/);

      const second = await fetch(`${url}/api/overview`, {
        headers: { Cookie: cookie, 'If-None-Match': etag },
      });
      assert.equal(second.status, 304);
      assert.equal(await second.text(), '');
    } finally {
      await close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Soglie dinamiche: validazione warn < crit, salvataggio via API e ripristino predefiniti', async () => {
    const dir = tmpDir();
    const { url, close } = await startApp(dir);
    try {
      const login = await fetch(`${url}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'AdminPasswordSuperSicura2026!' }),
      });
      const cookie = login.headers.get('set-cookie').split(';')[0];

      const bad = await fetch(`${url}/api/thresholds`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ diskTempWarn: 70, diskTempCrit: 60 }),
      });
      assert.equal(bad.status, 400);

      const ok = await fetch(`${url}/api/thresholds`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ diskTempWarn: 50, diskTempCrit: 62, flappingChecks: 3 }),
      });
      assert.equal(ok.status, 200);
      const body = await ok.json();
      assert.equal(body.thresholds.diskTempWarn, 50);
      assert.equal(body.thresholds.flappingChecks, 3);

      const rst = await fetch(`${url}/api/thresholds/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: '{}',
      });
      assert.equal(rst.status, 200);
      assert.equal((await rst.json()).thresholds.diskTempWarn, 55);
    } finally {
      await close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Guardia anti-flapping: ritarda i warning morbidi di N letture ma fa scattare subito i guasti critici', () => {
    const dir = tmpDir();
    try {
      const store = createStore({ dir });
      const alerts = createAlerts({ store, staleMin: 3, startedAt: 0 });
      const srv = { id: 's1', name: 'Milano · PVE' };
      const softTemp = {
        severity: 'warning',
        category: 'disk',
        id: 'disk-temp|pve1|/dev/sda',
        node: 'pve1',
        message: 'Temperatura disco alta (56°C)',
      };
      const critDisk = {
        severity: 'critical',
        category: 'disk',
        node: 'pve1',
        message: 'Disco guasto (SMART FAILED): /dev/sdb',
      };

      // 1ª lettura: warning morbido trattenuto; guasto critico immediato!
      const ev1 = alerts.trackIssues(srv, [softTemp, critDisk], { flappingChecks: 2 });
      assert.equal(ev1.length, 1);
      assert.equal(ev1[0].severity, 'critical');

      // Se alla lettura successiva il picco di temperatura rientra, nessun falso allarme!
      const evDrop = alerts.trackIssues(srv, [critDisk], { flappingChecks: 2 });
      assert.equal(evDrop.length, 0);

      // Due letture consecutive fuori soglia => ora il warning morbido si apre davvero
      assert.equal(alerts.trackIssues(srv, [softTemp, critDisk], { flappingChecks: 2 }).length, 0);
      const evConfirmed = alerts.trackIssues(srv, [softTemp, critDisk], { flappingChecks: 2 });
      assert.equal(evConfirmed.length, 1);
      assert.equal(evConfirmed[0].id, 'disk-temp|pve1|/dev/sda');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Metriche storiche: registra CPU %, RAM % e temperatura massima dischi per nodo (SMART + HW RAID)', () => {
    const dir = tmpDir();
    try {
      const metrics = createMetrics({ dir, thresholds: { storageWarn: 85, forecastDays: 14 } });
      const id = '11111111-2222-4333-8444-555555555555';
      const snap = {
        reachable: true,
        nodes: [{ name: 'pve01', online: true, cpu: 0.42, mem: 32e9, maxmem: 64e9 }],
        storages: [],
        pools: [],
        disks: [{ node: 'pve01', devpath: '/dev/sda', temp: 41, wearout: 90 }],
        hwraid: [{ node: 'pve01', drives: [{ slot: '0:1', tempC: 53 }] }],
      };
      const samples = samplesFrom(snap);
      assert.equal(samples.find((s) => s.kind === 'cpu')?.value[0], 42);
      assert.equal(samples.find((s) => s.kind === 'ram')?.value[0], 50);
      assert.equal(samples.find((s) => s.kind === 'temp')?.value[0], 53);

      const t0 = Date.now() - 2 * 3600 * 1000;
      metrics.record(id, snap, t0);
      metrics.record(id, snap, t0 + 3600 * 1000);
      const series = metrics.getMetrics(id, '14d', t0 + 3600 * 1000);
      assert.ok(series.some((s) => s.kind === 'cpu' && s.points.length === 2));
      assert.ok(series.some((s) => s.kind === 'ram' && s.points.length === 2));
      assert.ok(series.some((s) => s.kind === 'temp' && s.points[1][1] === 53));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
