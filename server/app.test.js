import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { PVE_API, PBS_API } from './fixtures/proxmox-api.js';

// Configurazione prima di importare l'app (config legge l'ambiente all'import)
const PASSWORD = 'Test-Password-Robusta-2026!';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-app-'));
process.env.ADMIN_PASSWORD = PASSWORD;
process.env.NODE_ENV = 'production';

const { createAuth } = await import('./security/auth.js');
const { createApp } = await import('./app.js');
const { config } = await import('./config.js');

let server;
let base;
let cookie = '';

const req = (p, { method = 'GET', body, headers = {}, raw } = {}) =>
  fetch(base + p, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });

function agentReport(node, product, api) {
  let out = `===PP:meta===\nagent_version=2\nhostname=${node}\nproduct=${product}\n`;
  for (const [p, data] of Object.entries(api)) out += `===PP:api ${p}===\n${JSON.stringify(data)}\n`;
  return out;
}

before(async () => {
  const auth = await createAuth({ ...config.auth, production: true, disabled: false });
  server = createApp({ auth }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('header di sicurezza e API protette', async () => {
  const res = await req('/api/overview');
  assert.equal(res.status, 401);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('richieste da altri siti o non JSON vengono rifiutate', async () => {
  const cross = await req('/api/login', {
    method: 'POST',
    body: { password: PASSWORD },
    headers: { Origin: 'https://sito-malevolo.example' },
  });
  assert.equal(cross.status, 403);
  const form = await req('/api/login', {
    method: 'POST',
    raw: `password=${PASSWORD}`,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  assert.equal(form.status, 415);
});

test('login: password errata e corretta, cookie sicuro', async () => {
  const bad = await req('/api/login', { method: 'POST', body: { password: 'sbagliata' } });
  assert.equal(bad.status, 401);
  const ok = await req('/api/login', { method: 'POST', body: { password: PASSWORD } });
  assert.equal(ok.status, 200);
  const setCookie = ok.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  cookie = setCookie.split(';')[0];
  assert.equal((await req('/api/overview')).status, 200);
});

test('sede in modalità agent: report compresso, dati visibili, tipo rilevato', async () => {
  const created = await req('/api/servers', { method: 'POST', body: { name: 'Sede Test' } });
  assert.equal(created.status, 201);
  const srv = await created.json();
  assert.equal(srv.mode, 'agent');
  const { token } = await (await req(`/api/servers/${srv.id}/agent`)).json();
  assert.match(token, /^ppa_[a-f0-9]{40}$/);

  const body = zlib.gzipSync(agentReport('pve1', 'pve', PVE_API));
  const sent = await fetch(`${base}/api/agent/report`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain', 'Content-Encoding': 'gzip' },
    body,
  });
  assert.equal(sent.status, 200);
  assert.match(await sent.text(), /Collegato a ProxPulse: nodo "pve1"/);

  await new Promise((r) => setTimeout(r, 200));
  const { snapshot } = await (await req(`/api/servers/${srv.id}`)).json();
  assert.equal(snapshot.reachable, true);
  assert.equal(snapshot.status, 'critical'); // il fixture contiene un disco guasto e un pool degradato
  assert.equal(snapshot.nodes.length, 2);
  assert.ok(snapshot.issues.some((i) => /SMART FAILED/.test(i.message)));

  // un report troppo ravvicinato dallo stesso nodo viene scartato
  const again = await fetch(`${base}/api/agent/report`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: agentReport('pve1', 'pve', PVE_API),
  });
  assert.equal(again.status, 429);

  // un PBS registrato per errore come PVE viene corretto automaticamente
  const pbs = await (
    await req('/api/servers', { method: 'POST', body: { name: 'Backup', type: 'pve' } })
  ).json();
  const pbsToken = (await (await req(`/api/servers/${pbs.id}/agent`)).json()).token;
  const r2 = await fetch(`${base}/api/agent/report`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${pbsToken}` },
    body: agentReport('pbs01', 'pbs', PBS_API),
  });
  assert.equal(r2.status, 200);
  const list = await (await req('/api/servers')).json();
  assert.equal(list.find((s) => s.id === pbs.id).type, 'pbs');
});

test('backup: esportazione e ripristino con conferma password, agent ancora accettati', async () => {
  const site = await (await req('/api/servers', { method: 'POST', body: { name: 'Sede Backup' } })).json();
  const { token } = await (await req(`/api/servers/${site.id}/agent`)).json();
  const passphrase = 'Passphrase-Backup-Robusta-99';

  const wrong = await req('/api/backup/export', {
    method: 'POST',
    body: { password: 'sbagliata', passphrase },
  });
  assert.equal(wrong.status, 403, 'senza la password giusta niente backup');
  const weak = await req('/api/backup/export', {
    method: 'POST',
    body: { password: PASSWORD, passphrase: 'x' },
  });
  assert.equal(weak.status, 400);

  const res = await req('/api/backup/export', { method: 'POST', body: { password: PASSWORD, passphrase } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /attachment; filename="?proxpulse-.+\.ppbak/);
  const file = await res.text();
  assert.ok(!file.includes(token));
  const total = (await (await req('/api/servers')).json()).length;

  await req(`/api/servers/${site.id}`, { method: 'DELETE' });
  const restored = await req('/api/backup/restore', {
    method: 'POST',
    body: { password: PASSWORD, passphrase, backup: file },
  });
  assert.equal(restored.status, 200);
  assert.equal((await restored.json()).servers, total);
  assert.ok((await (await req('/api/servers')).json()).some((s) => s.id === site.id));

  const report = (node) =>
    fetch(`${base}/api/agent/report`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: agentReport(node, 'pve', PVE_API),
    });
  const sent = await report('pve-b1');
  assert.equal(sent.status, 200, 'il token della sede funziona ancora dopo il ripristino');
  assert.equal(sent.headers.get('x-proxpulse-move-to'), null);

  // spostamento degli agent su un nuovo indirizzo
  const http = await req('/api/backup/agent-move', {
    method: 'PUT',
    body: { password: PASSWORD, url: 'http://nuovo.example.it' },
  });
  assert.equal(http.status, 400);
  const move = await req('/api/backup/agent-move', {
    method: 'PUT',
    body: { password: PASSWORD, url: 'https://nuovo.example.it/' },
  });
  assert.equal(move.status, 200);
  assert.equal((await report('pve-b2')).headers.get('x-proxpulse-move-to'), 'https://nuovo.example.it');
  await req('/api/backup/agent-move', { method: 'DELETE' });
  assert.equal((await report('pve-b3')).headers.get('x-proxpulse-move-to'), null);
});

test('token agent errato: rifiutato e, se ripetuto, IP bloccato', async () => {
  const send = () =>
    fetch(`${base}/api/agent/report`, {
      method: 'POST',
      headers: { Authorization: `Bearer ppa_${'0'.repeat(40)}` },
      body: '===PP:meta===\n',
    });
  assert.equal((await send()).status, 401);
  for (let i = 0; i < 9; i++) await send();
  assert.equal((await send()).status, 429);
});

test('segreti mai restituiti dalle API', async () => {
  await req('/api/servers', {
    method: 'POST',
    body: {
      name: 'Diretto',
      mode: 'api',
      host: '10.0.0.1',
      tokenId: 'monitor@pve!t',
      tokenSecret: 'SEGRETO-123',
    },
  });
  const text = await (await req('/api/servers')).text();
  assert.ok(!text.includes('SEGRETO-123'));
  assert.ok(!/agentToken|tokenSecretEnc/.test(text));
  const onDisk = fs.readFileSync(path.join(process.env.DATA_DIR, 'servers.json'), 'utf8');
  assert.ok(!onDisk.includes('SEGRETO-123'));
});

test('logout invalida la sessione', async () => {
  assert.equal((await req('/api/logout', { method: 'POST', body: {} })).status, 200);
  assert.equal((await req('/api/overview')).status, 401);
  cookie = '';
});

test('5 password errate dallo stesso IP => blocco', async () => {
  for (let i = 0; i < 5; i++) await req('/api/login', { method: 'POST', body: { password: `errata-${i}` } });
  const res = await req('/api/login', { method: 'POST', body: { password: PASSWORD } });
  assert.equal(res.status, 429);
});
