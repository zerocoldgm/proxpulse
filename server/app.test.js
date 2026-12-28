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
  assert.deepEqual(body, { active: [], history: [], starting: false, activeChannels: [] });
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

test('aggiornamento degli agent dal pannello: chiave con password, firma controllata, proposta solo su richiesta', async () => {
  const { demoSigner } = await import('./demo/signing.js');
  const { AGENT_SCRIPT } = await import('./agent/scripts.js');
  const { AGENT_VERSION } = await import('./agent/report.js');
  const script = fs.readFileSync(AGENT_SCRIPT);
  const mine = demoSigner();
  const other = demoSigner();
  const put = (p, body) => req(p, { method: 'PUT', body });
  const signing = async () => (await (await req('/api/agents')).json()).signing;

  assert.deepEqual(await signing(), {
    key: null,
    fingerprint: null,
    version: AGENT_VERSION,
    signed: false,
    signedAt: null,
  });
  assert.equal((await fetch(`${base}/agent/proxpulse-agent.sh.sig`)).status, 404);

  // la chiave finirà nei comandi di installazione: serve di nuovo la password, e deve essere una chiave
  assert.equal((await put('/api/agents/signing-key', { key: mine.key })).status, 403);
  const bad = await put('/api/agents/signing-key', { key: 'ssh-rsa AAAA', password: PASSWORD });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /proxpulse-firma\.pub/);
  const set = await put('/api/agents/signing-key', {
    key: `ssh-ed25519 ${mine.key} io@pc`,
    password: PASSWORD,
  });
  assert.equal(set.status, 200);
  const state = (await set.json()).signing;
  assert.equal(state.key, mine.key);
  assert.match(state.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/);
  assert.equal(state.signed, false);

  // un server con un nodo rimasto indietro, che accetta la mia chiave
  const srv = await (await req('/api/servers', { method: 'POST', body: { name: 'Sede firmata' } })).json();
  const { token, updateKey } = await (await req(`/api/servers/${srv.id}/agent`)).json();
  assert.equal(updateKey, mine.key);
  const report = (node, key) =>
    fetch(`${base}/api/agent/report`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: `===PP:meta===\nagent_version=1\nhostname=${node}\nproduct=pve\nupdate_key=${key}\n`,
    });
  const offered = async (node, key) => (await report(node, key)).headers.get('x-proxpulse-update');
  const update = () => req('/api/agents/update', { method: 'POST', body: { serverId: srv.id } });

  // senza una firma valida non si può chiedere nulla
  assert.equal((await update()).status, 400);
  for (const signature of [
    '',
    'ciao',
    other.sign(script, 'proxpulse-agent'),
    mine.sign(Buffer.from('altro'), 'proxpulse-agent'),
  ]) {
    const res = await put('/api/agents/signature', { signature });
    assert.equal(res.status, 400, signature.slice(0, 40));
  }
  assert.equal((await signing()).signed, false);

  const signature = mine.sign(script, 'proxpulse-agent');
  const signed = await put('/api/agents/signature', { signature });
  assert.equal(signed.status, 200);
  assert.equal((await signed.json()).signing.signed, true);
  const served = await fetch(`${base}/agent/proxpulse-agent.sh.sig`);
  assert.equal(served.status, 200);
  assert.equal(await served.text(), signature);

  // firma pronta, ma finché non lo chiedo dal pannello ai nodi non viene proposto nulla
  assert.equal(await offered('n1', mine.key), null);
  assert.equal(
    (await req('/api/agents/update', { method: 'POST', body: { serverId: 'inesistente' } })).status,
    404,
  );
  const asked = await update();
  assert.equal(asked.status, 200);
  const view = (await asked.json()).servers.find((s) => s.id === srv.id);
  assert.equal(view.canUpdate, true);
  assert.ok(view.updateRequestedAt);
  assert.deepEqual(
    view.nodes.map((n) => [n.node, n.state, n.remote]),
    [['n1', 'outdated', 'on']],
  );

  // proposto solo ai nodi di quel server che usano la mia chiave
  assert.equal(await offered('n2', mine.key), String(AGENT_VERSION));
  assert.equal(await offered('n3', other.key), null);
  assert.equal(await offered('n4', ''), null);
  const nodes = (await (await req('/api/agents')).json()).servers.find((s) => s.id === srv.id).nodes;
  assert.deepEqual(
    nodes.map((n) => n.remote),
    ['on', 'on', 'other-key', 'off'],
  );

  // update-all avvia l'aggiornamento su tutti i server pronti non ancora richiesti
  const srv2 = await (await req('/api/servers', { method: 'POST', body: { name: 'Sede firmata 2' } })).json();
  const tok2 = (await (await req(`/api/servers/${srv2.id}/agent`)).json()).token;
  await fetch(`${base}/api/agent/report`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tok2}` },
    body: `===PP:meta===\nagent_version=1\nhostname=n-all\nproduct=pve\nupdate_key=${mine.key}\n`,
  });
  const bulk = await req('/api/agents/update-all', { method: 'POST', body: {} });
  assert.equal(bulk.status, 200);
  const bulkJson = await bulk.json();
  assert.equal(bulkJson.requestedCount, 1);
  assert.ok(bulkJson.servers.find((s) => s.id === srv2.id).updateRequestedAt);
  await req(`/api/servers/${srv2.id}`, { method: 'DELETE' });

  // cambiare chiave invalida la firma: niente più proposte né firma servita
  assert.equal((await put('/api/agents/signing-key', { key: other.key, password: PASSWORD })).status, 200);
  assert.equal((await signing()).signed, false);
  assert.equal((await fetch(`${base}/agent/proxpulse-agent.sh.sig`)).status, 404);
  assert.equal(await offered('n5', mine.key), null);
  assert.equal(await offered('n6', other.key), null);

  // togliere la chiave spegne tutto
  assert.equal((await put('/api/agents/signing-key', { key: '', password: PASSWORD })).status, 200);
  assert.equal((await signing()).key, null);
  await req(`/api/servers/${srv.id}`, { method: 'DELETE' });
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

/** Un'installazione a sé dietro un proxy (come con Caddy): `from(ip, …)` fa una richiesta da quell'indirizzo. */
async function behindProxy(settings = {}) {
  const own = testServices({ settings: { trustProxy: 1, ...settings } });
  const auth = await createAuth({
    ...config.auth,
    password: PASSWORD,
    production: true,
    disabled: false,
    twoFactor: own.twoFactor,
  });
  const app = createApp({ auth, services: own }).listen(0, '127.0.0.1');
  await new Promise((r) => app.once('listening', r));
  const url = `http://127.0.0.1:${app.address().port}`;
  const from = (ip, p, { body, headers, ...options } = {}) =>
    fetch(url + p, {
      redirect: 'manual',
      ...options,
      ...(body && typeof body !== 'string'
        ? { method: options.method || 'POST', body: JSON.stringify(body) }
        : { body }),
      headers: {
        ...(body && typeof body !== 'string' ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
        'X-Forwarded-For': ip,
      },
    });
  /** Accede da `ip` e restituisce il cookie di sessione. */
  const login = async (ip) => {
    const res = await from(ip, '/api/login', { body: { password: PASSWORD } });
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie').split(';')[0];
  };
  return { services: own, from, login, close: () => app.close() };
}

test('pannello limitato ad alcuni indirizzi: gli altri non vedono nulla, gli agent passano', async () => {
  const { parseAllowList } = await import('./security/allow-ips.js');
  const { from, close } = await behindProxy({ allowIps: parseAllowList('203.0.113.7, 2001:db8:1::/64') });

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
    const login = await from(stranger, '/api/login', { body: { password: PASSWORD } });
    assert.equal(login.status, 403);
    assert.equal(login.headers.get('set-cookie'), null);
    // un indirizzo dichiarato dal client non conta: vale solo quello visto dal proxy
    assert.equal((await from(`203.0.113.7, ${stranger}`, '/api/me')).status, 403);

    // i nodi delle sedi continuano a installare l'agent e a inviare i dati
    assert.equal((await from(stranger, '/agent/install.sh')).status, 200);
    // la firma dell'agent è pubblica come gli script: qui manca (404), ma non è bloccata (403)
    assert.equal((await from(stranger, '/agent/proxpulse-agent.sh.sig')).status, 404);
    const report = await from(stranger, '/api/agent/report', { method: 'POST', body: 'x' });
    assert.equal(report.status, 401); // arriva al controllo del token, non al blocco per indirizzo
  } finally {
    close();
  }
});

test('indirizzi ammessi scelti dal pannello: serve la password e non ci si può chiudere fuori', async () => {
  const { from, login, close } = await behindProxy();
  const mine = '203.0.113.7';
  const stranger = '198.51.100.9';

  try {
    const cookie = await login(mine);
    const call = (p, options) => from(mine, p, { ...options, headers: { Cookie: cookie } });
    const save = (entries, password = PASSWORD) =>
      call('/api/access', { method: 'PUT', body: { entries, password } });

    const before = await (await call('/api/access')).json();
    assert.deepEqual(
      {
        restricted: before.restricted,
        mine: before.mine,
        fixed: before.fixed,
        entries: before.entries,
        items: before.items,
        recovery: before.recovery,
        twoFactor: before.twoFactor,
      },
      {
        restricted: false,
        mine,
        fixed: [],
        entries: [],
        items: [],
        recovery: null,
        twoFactor: { enabled: false, enabledAt: null, recoveryLeft: 0 },
      },
    );
    assert.equal(before.sessions.length, 1);
    assert.equal(before.sessions[0].current, true);

    assert.equal((await save([mine], 'sbagliata')).status, 403);
    const locked = await save(['198.51.100.0/24']);
    assert.equal(locked.status, 400);
    assert.match((await locked.json()).error, /resteresti fuori.*203\.0\.113\.7/);
    const wrong = await save([mine, 'casa.example.it']);
    assert.equal(wrong.status, 400);
    assert.match((await wrong.json()).error, /^"casa\.example\.it" non è un indirizzo IP/);
    assert.equal((await from(stranger, '/api/me')).status, 200); // nessun tentativo ha cambiato nulla

    const saved = await save([mine, ' 10.0.0.0/8 ', mine]);
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json()).entries, [mine, '10.0.0.0/8']);
    assert.equal((await from(stranger, '/api/me')).status, 403); // subito, senza riavvio
    assert.equal((await from('10.1.2.3', '/api/me')).status, 200);

    assert.equal((await save([])).status, 200);
    assert.equal((await from(stranger, '/api/me')).status, 200);
  } finally {
    close();
  }
});

test('gli indirizzi scelti dal pannello restano dopo un riavvio e si sommano a quelli fissi', async () => {
  const { parseAllowList } = await import('./security/allow-ips.js');
  const { createAccess } = await import('./core/access.js');
  const { settings } = testServices();
  createAccess({ settings }).setEntries(['203.0.113.7'], { from: '203.0.113.7' });

  const restarted = createAccess({ settings, fixed: parseAllowList('192.0.2.1') });
  assert.equal(restarted.allows('203.0.113.7'), true);
  assert.equal(restarted.allows('192.0.2.1'), true);
  assert.equal(restarted.allows('198.51.100.9'), false);
  // chi arriva da un indirizzo fisso può svuotare l'elenco del pannello senza restare fuori
  restarted.setEntries([], { from: '192.0.2.1' });
  assert.deepEqual(restarted.describe('192.0.2.1').fixed, ['192.0.2.1']);
  assert.equal(restarted.allows('203.0.113.7'), false);
});

test('link di emergenza: chi è rimasto fuori rientra con codice e password, senza il codice non esiste', async () => {
  const { services: own, from, login, close } = await behindProxy();
  const mine = '203.0.113.7';
  const moved = '2001:db8:9:1:aaaa:bbbb:cccc:dddd'; // il nuovo indirizzo dopo il cambio

  try {
    const cookie = await login(mine);
    const call = (p, options) => from(mine, p, { ...options, headers: { Cookie: cookie } });
    await call('/api/access', { method: 'PUT', body: { entries: [mine], password: PASSWORD } });

    assert.equal((await call('/api/access/recovery', { body: { password: 'sbagliata' } })).status, 403);
    const created = await (await call('/api/access/recovery', { body: { password: PASSWORD } })).json();
    assert.match(created.link, /^http:\/\/127\.0\.0\.1:\d+\/sblocco\/[\w-]{43}$/);
    assert.ok(created.recovery.createdAt);
    const path = new URL(created.link).pathname;
    // sul disco c'è solo l'impronta del codice
    assert.ok(!JSON.stringify(own.settings.get('panelAccess')).includes(path.split('/')[2]));

    // senza il codice giusto: lo stesso rifiuto di qualsiasi altra pagina
    const guess = await from(moved, '/sblocco/' + 'A'.repeat(43));
    assert.equal(guess.status, 403);
    assert.equal(await guess.text(), `Accesso non consentito dall'indirizzo ${moved}.\n`);
    assert.equal(
      (await from(moved, '/sblocco/' + 'A'.repeat(43), { method: 'POST', body: 'x' })).status,
      403,
    );

    // con il codice: la pagina che chiede la password, con il suo stile
    const page = await from(moved, path);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Accesso di emergenza[\s\S]*2001:db8:9:1::\/64[\s\S]*name="password"/);
    assert.equal(
      (await from(moved, `${path}/stile.css`)).headers.get('content-type'),
      'text/css; charset=utf-8',
    );

    const form = (password) =>
      from(moved, path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ password }).toString(),
      });
    const refused = await form('sbagliata');
    assert.equal(refused.status, 401);
    assert.match(await refused.text(), /role="alert">Password errata/);
    assert.equal((await from(moved, '/api/me')).status, 403); // ancora fuori

    const entered = await form(PASSWORD);
    assert.equal(entered.status, 303);
    assert.equal(entered.headers.get('location'), '/');
    const session = entered.headers.get('set-cookie').split(';')[0];
    const me = await from(moved, '/api/me', { headers: { Cookie: session } });
    assert.equal((await me.json()).authenticated, true);
    // è entrata la rete /64 del nuovo indirizzo; quello di prima resta ammesso
    assert.deepEqual(own.access.describe(moved).entries, [mine, '2001:db8:9:1::/64']);
    assert.equal((await from('2001:db8:9:1::5', '/api/me')).status, 200);

    // disattivato o sostituito, il vecchio link non vale più
    assert.equal((await call('/api/access/recovery', { method: 'DELETE' })).status, 200);
    assert.equal((await from('198.51.100.9', path)).status, 403);
  } finally {
    close();
  }
});

test('sblocco mobile a tempo (4h) scade automaticamente, 2FA TOTP protegge login e dispositivi connessi', async () => {
  const { totpCode } = await import('./security/totp.js');
  const { services: own, from, login, close } = await behindProxy();
  const office = '203.0.113.7';
  const mobile = '198.51.100.44';

  try {
    const cookieOffice = await login(office);
    const call = (p, options) => from(office, p, { ...options, headers: { Cookie: cookieOffice } });

    // IP fisso ufficio con etichetta
    const saved = await (
      await call('/api/access', {
        method: 'PUT',
        body: { entries: [{ ip: office, label: 'Ufficio' }], password: PASSWORD },
      })
    ).json();
    assert.equal(saved.items[0].label, 'Ufficio');

    // Attivazione 2FA TOTP
    const setup = await (await call('/api/access/2fa/setup', { body: { password: PASSWORD } })).json();
    assert.match(setup.uri, /^otpauth:\/\/totp\//);
    const confirmed = await (
      await call('/api/access/2fa/confirm', { body: { code: totpCode(setup.secret) } })
    ).json();
    assert.equal(confirmed.twoFactor.enabled, true);
    assert.equal(confirmed.recoveryCodes.length, 8);

    // Login da ufficio ora richiede il codice 2FA; con codice + trustDevice rilascia cookie dispositivo fidato
    const step1 = await from(office, '/api/login', { body: { password: PASSWORD } });
    assert.equal(step1.status, 401);
    assert.equal((await step1.json()).requires2fa, true);

    // Usa un codice di recupero monouso con trustDevice=true
    const recoveryCode = confirmed.recoveryCodes[0];
    const step2 = await from(office, '/api/login', {
      body: { password: PASSWORD, totp: recoveryCode, trustDevice: true },
    });
    assert.equal(step2.status, 200);
    const setCookies = step2.headers.getSetCookie();
    const trustCookie = setCookies.find((c) => c.includes('pp_device='))?.split(';')[0];
    assert.ok(trustCookie, 'rilascia cookie dispositivo fidato');

    // Lo stesso dispositivo fidato rientra con la sola password (senza ridigitare 2FA)
    const trustedLogin = await from(office, '/api/login', {
      body: { password: PASSWORD },
      headers: { Cookie: trustCookie },
    });
    assert.equal(trustedLogin.status, 200);

    // Sblocco mobile da 4G con durata 4 ore + codice di recupero 2FA
    const created = await (await call('/api/access/recovery', { body: { password: PASSWORD } })).json();
    const unlockPath = new URL(created.link).pathname;
    const unlockPage = await from(mobile, unlockPath);
    assert.match(await unlockPage.text(), /name="totp"/);
    const unlocked = await from(mobile, unlockPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        password: PASSWORD,
        totp: confirmed.recoveryCodes[1],
        duration: '4',
        label: '4G telefono',
      }).toString(),
    });
    assert.equal(unlocked.status, 303);
    const mobileItem = own.access.describe(mobile).items.find((x) => x.ip === mobile);
    assert.equal(mobileItem.label, '4G telefono');
    assert.ok(mobileItem.expiresAt, 'ha una scadenza automatica');
    assert.equal(own.access.allows(mobile), true);
    // Dopo 5 ore l'accesso 4G è scaduto automaticamente mentre l'ufficio resta sempre aperto
    const fiveHoursLater = Date.now() + 5 * 3600 * 1000;
    assert.equal(own.access.allows(mobile, fiveHoursLater), false);
    assert.equal(own.access.allows(office, fiveHoursLater), true);

    // Dispositivi connessi: revoca degli altri dispositivi mantiene solo la sessione corrente
    const revoked = await (await call('/api/access/sessions/revoke-others', { body: {} })).json();
    assert.ok(revoked.revoked >= 2);
    assert.equal(revoked.sessions.length, 1);

    // Disattivazione 2FA con password
    const disabled = await (await call('/api/access/2fa/disable', { body: { password: PASSWORD } })).json();
    assert.equal(disabled.twoFactor.enabled, false);
  } finally {
    close();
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

test('indirizzi ammessi da riga di comando: la prima installazione li imposta, dal server si rientra', async () => {
  const { spawnSync } = await import('node:child_process');
  const { createAccess } = await import('./core/access.js');
  const own = testServices();
  own.store.flush();
  const cli = (...args) =>
    spawnSync(process.execPath, ['server/cli/panel-access.js', ...args], {
      env: { ...process.env, DATA_DIR: own.config.dataDir, ADMIN_ALLOW_IPS: '' },
      encoding: 'utf8',
    });
  const saved = () => createAccess({ settings: testServices({ dataDir: own.config.dataDir }).settings });

  assert.equal(cli('add', '203.0.113.7').status, 0);
  assert.equal(cli('add', '2001:db8:1::/64,203.0.113.7').status, 0); // si aggiunge a quelli che ci sono
  assert.equal(cli('show').stdout, '203.0.113.7, 2001:db8:1::/64\n');
  assert.equal(saved().allows('203.0.113.7'), true);
  assert.equal(saved().allows('198.51.100.9'), false);

  const wrong = cli('add', 'casa.example.it');
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /"casa\.example\.it" non è un indirizzo IP/);
  assert.equal(cli('show').stdout, '203.0.113.7, 2001:db8:1::/64\n'); // un errore non cambia nulla

  assert.equal(cli('clear').status, 0);
  assert.equal(saved().allows('198.51.100.9'), true);
  assert.equal(cli().status, 2);
});

test('comando unico di sede: auto-registra PVE cluster, PVE singolo e PBS, assegna token definitivi', async () => {
  const { from, login, close } = await behindProxy();
  try {
    const c = await login('203.0.113.10');
    const call = (p, opts = {}) =>
      from('203.0.113.10', p, { ...opts, headers: { Cookie: c, ...opts.headers } });

    const issued = await (
      await call('/api/sites/enrollment', {
        method: 'POST',
        body: { site: 'Bologna', profile: 'essential', ttlHours: 24 },
      })
    ).json();
    assert.equal(issued.site, 'Bologna');
    assert.equal(issued.profile, 'essential');
    assert.match(issued.token, /^pps_[a-f0-9]{40}$/);

    // elenco pubblico: nessun segreto esposto
    const listText = await (await call('/api/sites/enrollments')).text();
    assert.ok(!listText.includes(issued.token));
    assert.ok(listText.includes('Bologna'));

    const postReport = (token, body) =>
      from('198.51.100.50', '/api/agent/report', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' },
        body,
      });

    // 1) Nodo 1 di un cluster PVE -> crea il server Cluster lab e assegna token definitivo
    const r1 = await postReport(issued.token, agentReport('pve1', 'pve', PVE_API));
    assert.equal(r1.status, 200);
    const clusterToken = r1.headers.get('x-proxpulse-token');
    assert.match(clusterToken, /^ppa_[a-f0-9]{40}$/);
    assert.match(await r1.text(), /registrato automaticamente nella sede "Bologna"/);

    // 2) Nodo 2 dello STESSO cluster con lo stesso comando di sede -> riaggancia lo stesso server!
    const pve2Api = {
      ...PVE_API,
      '/cluster/status': [
        { type: 'cluster', name: 'lab', quorate: 1, nodes: 2 },
        { type: 'node', name: 'pve1', local: 0, online: 1 },
        { type: 'node', name: 'pve2', local: 1, online: 1 },
      ],
    };
    const r2 = await postReport(issued.token, agentReport('pve2', 'pve', pve2Api));
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get('x-proxpulse-token'), clusterToken);

    // 3) Un Proxmox VE standalone separato nella stessa sede -> crea un secondo server
    const soloApi = {
      ...PVE_API,
      '/cluster/status': [{ type: 'node', name: 'pve-solo', local: 1, online: 1 }],
      '/nodes': [{ node: 'pve-solo', status: 'online', cpu: 0.1, maxcpu: 4, mem: 1, maxmem: 2, uptime: 10 }],
    };
    const r3 = await postReport(issued.token, agentReport('pve-solo', 'pve', soloApi));
    assert.equal(r3.status, 200);
    const soloToken = r3.headers.get('x-proxpulse-token');
    assert.match(soloToken, /^ppa_[a-f0-9]{40}$/);
    assert.notEqual(soloToken, clusterToken);

    // 4) Un PBS nella stessa sede con lo stesso comando -> crea un terzo server PBS
    const r4 = await postReport(issued.token, agentReport('pbs-bo', 'pbs', PBS_API));
    assert.equal(r4.status, 200);
    const pbsToken = r4.headers.get('x-proxpulse-token');
    assert.match(pbsToken, /^ppa_[a-f0-9]{40}$/);
    assert.notEqual(pbsToken, clusterToken);
    assert.notEqual(pbsToken, soloToken);

    const servers = await (await call('/api/servers')).json();
    assert.equal(servers.length, 3);
    assert.ok(servers.every((s) => s.site === 'Bologna' && s.profile === 'essential'));
    assert.equal(servers.filter((s) => s.type === 'pbs').length, 1);

    // 5) Revoca del token di sede: nuovi server rifiutati, quelli già collegati continuano a funzionare
    assert.equal((await call('/api/sites/enrollment?site=Bologna', { method: 'DELETE' })).status, 200);
    assert.equal((await postReport(issued.token, agentReport('nuovo', 'pbs', PBS_API))).status, 401);
    assert.equal((await postReport(pbsToken, agentReport('pbs-bo', 'pbs', PBS_API))).status, 200);
    assert.equal((await postReport(pbsToken, agentReport('pbs-bo', 'pbs', PBS_API))).status, 429);
  } finally {
    close();
  }
});
