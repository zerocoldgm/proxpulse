import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { PVE_API, PBS_API } from './fixtures/proxmox-api.js';

// Come in produzione (cookie sicuri): config legge l'ambiente quando viene importato
const PASSWORD = 'Test-Password-Robusta-2026!';
process.env.NODE_ENV = 'production';

const { createAuth } = await import('./security/auth.js');
const { createApp } = await import('./app.js');
const { config } = await import('./config.js');
const { testServices } = await import('./testing/services.js');

const services = testServices();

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
  const auth = await createAuth({ ...config.auth, password: PASSWORD, production: true, disabled: false });
  server = createApp({ auth, services }).listen(0, '127.0.0.1');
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
  // il browser dichiara da dove parte la richiesta: da un altro sito non passa
  const fetchSite = (site) =>
    req('/api/logout', { method: 'POST', body: {}, headers: { 'Sec-Fetch-Site': site } }).then(
      (r) => r.status,
    );
  assert.equal(await fetchSite('cross-site'), 403);
  assert.equal(await fetchSite('same-site'), 403);
  assert.equal(await fetchSite('same-origin'), 200);
});

test('corpo delle richieste: 100 kB, un backup intero solo nel ripristino e solo dopo il login', async () => {
  const big = { password: PASSWORD, passphrase: 'x', backup: 'x'.repeat(300_000) };
  assert.equal((await req('/api/backup/restore', { method: 'POST', body: big })).status, 401);
  assert.equal((await req('/api/login', { method: 'POST', body: big })).status, 413);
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

test("avvisi: l'API dice se ProxPulse è ancora nell'attesa iniziale", async () => {
  const body = await (await req('/api/alerts')).json();
  assert.deepEqual(body, { active: [], history: [], starting: false });
  assert.equal(services.alerts.inStartupGrace(), false);
  // appena avviato (non nei test) gli avvisi restano in attesa dei dati di tutte le sedi
  assert.equal(testServices({ startedAt: Date.now() }).alerts.inStartupGrace(), true);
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
  const notBackup = await req('/api/backup/restore', {
    method: 'POST',
    body: { password: PASSWORD, passphrase, backup: 'x'.repeat(300_000) },
  });
  assert.equal(notBackup.status, 400, 'un file grande arriva al controllo del backup, non viene troncato');
  const heavy = JSON.parse(file);
  heavy.kdf.N = 2 ** 20;
  const refused = await req('/api/backup/restore', {
    method: 'POST',
    body: { password: PASSWORD, passphrase, backup: JSON.stringify(heavy) },
  });
  assert.match((await refused.json()).error, /Parametri di cifratura/);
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

test('token agent errato: rifiutato e, se ripetuto, IP bloccato; un token valido passa sempre', async () => {
  const send = (token = `ppa_${'0'.repeat(40)}`, body = '===PP:meta===\n') =>
    fetch(`${base}/api/agent/report`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body,
    });
  assert.equal((await send()).status, 401);
  for (let i = 0; i < 9; i++) await send();
  assert.equal((await send()).status, 429);
  // un altro server della stessa sede (stesso IP) con il token giusto non resta fuori
  const site = await (await req('/api/servers', { method: 'POST', body: { name: 'Stessa rete' } })).json();
  const { token } = await (await req(`/api/servers/${site.id}/agent`)).json();
  assert.equal((await send(token, agentReport('pve-nat', 'pve', PVE_API))).status, 200);
});

test('un comando non può registrare nodi senza limite', async () => {
  const site = await (await req('/api/servers', { method: 'POST', body: { name: 'Tanti nodi' } })).json();
  const { token } = await (await req(`/api/servers/${site.id}/agent`)).json();
  const { parseAgentReport } = await import('./agent/report.js');
  for (let i = 0; i < 64; i++)
    services.reports.storeReport(site.id, parseAgentReport(agentReport(`n${i}`, 'pve', {})));
  const res = await fetch(`${base}/api/agent/report`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: agentReport('in-piu', 'pve', PVE_API),
  });
  assert.equal(res.status, 409);
  assert.match(await res.text(), /già usato da 64 nodi/);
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
  const onDisk = fs.readFileSync(path.join(services.config.dataDir, 'servers.json'), 'utf8');
  assert.ok(!onDisk.includes('SEGRETO-123'));
});

test('logout invalida la sessione', async () => {
  assert.equal((await req('/api/logout', { method: 'POST', body: {} })).status, 200);
  assert.equal((await req('/api/overview')).status, 401);
  cookie = '';
});

test('5 password errate dallo stesso IP => blocco, anche con tante richieste insieme', async () => {
  const attempts = await Promise.all(
    Array.from({ length: 30 }, (_, i) =>
      req('/api/login', { method: 'POST', body: { password: `errata-${i}` } }),
    ),
  );
  const checked = attempts.filter((r) => r.status === 401).length;
  assert.equal(checked, 5, 'solo 5 password vengono davvero provate');
  assert.equal(attempts.filter((r) => r.status === 429).length, 25);
  const res = await req('/api/login', { method: 'POST', body: { password: PASSWORD } });
  assert.equal(res.status, 429);
});

test('pannello limitato ad alcuni indirizzi: gli altri non vedono nulla, gli agent passano', async () => {
  const { parseAllowList } = await import('./security/allow-ips.js');
  // come dietro Caddy: l'indirizzo del client è quello aggiunto dal proxy
  const limited = {
    ...services,
    config: { ...services.config, trustProxy: 1, allowIps: parseAllowList('203.0.113.7, 2001:db8:1::/64') },
  };
  const auth = await createAuth({ ...config.auth, password: PASSWORD, production: true, disabled: false });
  const app = createApp({ auth, services: limited }).listen(0, '127.0.0.1');
  await new Promise((r) => app.once('listening', r));
  const url = `http://127.0.0.1:${app.address().port}`;
  const from = (ip, p, options = {}) =>
    fetch(url + p, { ...options, headers: { ...options.headers, 'X-Forwarded-For': ip } });

  try {
    for (const ip of ['203.0.113.7', '2001:db8:1::42', '::ffff:203.0.113.7']) {
      const me = await from(ip, '/api/me');
      assert.equal(me.status, 200, ip);
      assert.equal((await me.json()).authenticated, false);
    }

    const stranger = '198.51.100.9';
    const page = await from(stranger, '/');
    assert.equal(page.status, 403);
    assert.equal(await page.text(), `Accesso non consentito dall'indirizzo ${stranger}.\n`);
    const api = await from(stranger, '/api/me');
    assert.equal(api.status, 403);
    assert.match((await api.json()).error, /198\.51\.100\.9/);
    // la password giusta da un indirizzo non ammesso non serve a niente
    const login = await from(stranger, '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: PASSWORD }),
    });
    assert.equal(login.status, 403);
    assert.equal(login.headers.get('set-cookie'), null);
    // un indirizzo dichiarato dal client non conta: vale solo quello visto dal proxy
    assert.equal((await from(`203.0.113.7, ${stranger}`, '/api/me')).status, 403);

    // i nodi delle sedi continuano a installare l'agent e a inviare i dati
    assert.equal((await from(stranger, '/agent/install.sh')).status, 200);
    const report = await from(stranger, '/api/agent/report', { method: 'POST', body: 'x' });
    assert.equal(report.status, 401); // arriva al controllo del token, non al blocco per indirizzo
  } finally {
    app.close();
  }
});

test('elenco degli indirizzi ammessi: vuoto = nessun limite, una voce sbagliata è un errore', async () => {
  const { parseAllowList } = await import('./security/allow-ips.js');
  assert.equal(parseAllowList(undefined), null);
  assert.equal(parseAllowList(' , '), null);

  const allow = parseAllowList('203.0.113.7;10.0.0.0/8 2001:db8::/32');
  assert.deepEqual(allow.entries, ['203.0.113.7', '10.0.0.0/8', '2001:db8::/32']);
  assert.equal(allow.allows('10.200.3.4'), true);
  assert.equal(allow.allows('2001:db8:ffff::1%eth0'), true);
  assert.equal(allow.allows('203.0.113.8'), false);
  assert.equal(allow.allows('2001:db9::1'), false);
  assert.equal(allow.allows(undefined), false);
  assert.equal(allow.allows('non-un-indirizzo'), false);

  for (const wrong of [
    'casa.example.it',
    '203.0.113.7/33',
    '203.0.113.7/x',
    '10.0.0.0/8/1',
    '2001:db8::/129',
  ])
    assert.throws(() => parseAllowList(wrong), /ADMIN_ALLOW_IPS/, wrong);
});
