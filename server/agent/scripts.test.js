import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import express from 'express';
import { agentScriptRoutes, agentReportRoutes } from '../routes/agent.js';
import { agentFleet } from '../core/agents.js';
import { AGENT_VERSION } from './report.js';
import { parsePublicKey } from '../security/sshsig.js';
import { testServices } from '../testing/services.js';

/**
 * Gli script veri (install.sh e proxpulse-agent.sh) eseguiti su un finto cluster Proxmox VE:
 * ogni nodo è una cartella (PROXPULSE_ROOT) e i comandi di sistema che gli script usano
 * (pvesh, ssh, systemctl, id) sono sostituiti da piccoli script che li imitano.
 */
const scripts = path.dirname(fileURLToPath(import.meta.url)) + '/scripts';
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-cluster-'));
const services = testServices();
const server = services.servers.createServer({ mode: 'agent', type: 'pve', site: 'Prova', name: 'Cluster' });
const token = services.servers.getAgentToken(server.id);
const IP = { pve1: '10.0.0.1', pve2: '10.0.0.2', pve3: '10.0.0.3', pve4: '10.0.0.4' };

let http;
let url;

const SHIMS = {
  id: 'echo 0',
  systemctl: 'echo "$*" >> "$PROXPULSE_ROOT/systemctl.log"',
  pveversion: 'echo pve-manager/8.3.2',
  // pvesh get PERCORSO …: lo stato del cluster dipende dal nodo su cui "gira"
  pvesh: `
    case "$2" in
      /cluster/status) cat "$FAKE_BASE/status-$FAKE_NODE.json" ;;
      /nodes) cat "$FAKE_BASE/nodes.json" ;;
      /version) echo '{"version":"8.3.2","release":"8.3"}' ;;
      *) echo '[]' ;;
    esac`,
  // ssh OPZIONI root@IP COMANDO: esegue il comando nella cartella di quel nodo, se è raggiungibile
  ssh: `
    command="\${*: -1}"
    address="\${*: -2:1}"
    echo "\${*:1:$#-1}" >> "$FAKE_BASE/ssh.log"
    node=$(sed -n "s/^\${address#root@} //p" "$FAKE_BASE/reachable")
    [ -n "$node" ] || { echo "ssh: connect to host \${address#root@} port 22: Connection timed out" >&2; exit 255; }
    PROXPULSE_ROOT="$FAKE_BASE/$node" FAKE_NODE="$node" exec bash -c "$command"`,
};

/** Descrive il cluster visto da ogni nodo: nodi presenti, accesi e raggiungibili via SSH. */
function cluster(nodes, { off = [], unreachable = [] } = {}) {
  for (const local of nodes) {
    const status = nodes.map((name) => ({
      type: 'node',
      name,
      ip: IP[name],
      local: name === local ? 1 : 0,
      online: off.includes(name) ? 0 : 1,
    }));
    fs.writeFileSync(`${base}/status-${local}.json`, JSON.stringify([{ type: 'cluster' }, ...status]));
    for (const dir of ['usr/local/bin', 'etc/systemd/system', 'var/lib'])
      fs.mkdirSync(`${base}/${local}/${dir}`, { recursive: true });
  }
  const list = nodes.map((node) => ({ node, status: off.includes(node) ? 'offline' : 'online' }));
  fs.writeFileSync(`${base}/nodes.json`, JSON.stringify(list));
  const reachable = nodes.filter((n) => !off.includes(n) && !unreachable.includes(n));
  fs.writeFileSync(`${base}/reachable`, reachable.map((n) => `${IP[n]} ${n}\n`).join(''));
}

/** Esegue un comando "sul nodo": restituisce codice di uscita e testo stampato. */
function onNode(node, command, args) {
  const env = {
    ...process.env,
    PATH: `${base}/bin:${process.env.PATH}`,
    PROXPULSE_ROOT: `${base}/${node}`,
    FAKE_BASE: base,
    FAKE_NODE: node,
  };
  return new Promise((resolve, reject) => {
    const child = spawn('bash', [command, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output: stripVTControlCharacters(output) }));
  });
}

const read = (node, file) => fs.readFileSync(`${base}/${node}/${file}`, 'utf8');
const installed = (node) => fs.existsSync(`${base}/${node}/usr/local/bin/proxpulse-agent`);

before(async () => {
  fs.mkdirSync(`${base}/bin`);
  for (const [name, body] of Object.entries(SHIMS))
    fs.writeFileSync(`${base}/bin/${name}`, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  const app = express();
  app.use(agentScriptRoutes(services));
  app.use('/api', agentReportRoutes({ ...services, onReport: () => {}, throttleMs: 0 }));
  http = app.listen(0, '127.0.0.1');
  await new Promise((r) => http.once('listening', r));
  url = `http://127.0.0.1:${http.address().port}`;
});
after(() => {
  http.close();
  fs.rmSync(base, { recursive: true, force: true });
});

test("la versione dello script dell'agent è quella che ProxPulse si aspetta", () => {
  const script = fs.readFileSync(`${scripts}/proxpulse-agent.sh`, 'utf8');
  const installer = fs.readFileSync(`${scripts}/install.sh`, 'utf8');
  assert.equal(Number(script.match(/^AGENT_VERSION=(\d+)$/m)?.[1]), AGENT_VERSION);
  assert.ok(!script.includes('\r'), 'proxpulse-agent.sh deve usare solo fine riga Unix LF');
  assert.ok(!installer.includes('\r'), 'install.sh deve usare solo fine riga Unix LF');
});

test("un solo comando installa l'agent su tutti i nodi raggiungibili del cluster", async () => {
  cluster(['pve1', 'pve2', 'pve3', 'pve4'], { unreachable: ['pve3'], off: ['pve4'] });
  // esattamente il comando che il pannello fa copiare: lo script arriva dallo standard input
  const pasted = `curl -fsSL ${url}/agent/install.sh | bash -s -- --url ${url} --token ${token} --all-nodes`;
  const run = await onNode('pve1', '-c', [pasted]);

  // il comando dice chiaramente dove è riuscito e dove no, ed esce con errore se manca un nodo
  assert.equal(run.code, 1, run.output);
  assert.match(run.output, /Agent installato: invierà i dati ogni minuto/);
  assert.match(run.output, /anche sugli altri nodi del cluster: pve2\n/);
  assert.match(run.output, /non installato su: pve3, pve4 \(spento o non raggiungibile\)/);
  assert.deepEqual(['pve1', 'pve2', 'pve3', 'pve4'].map(installed), [true, true, false, false]);

  // sull'altro nodo: stessi file, configurazione leggibile solo da root, timer attivo
  assert.equal(read('pve2', 'etc/proxpulse-agent.conf'), read('pve1', 'etc/proxpulse-agent.conf'));
  assert.equal(fs.statSync(`${base}/pve2/etc/proxpulse-agent.conf`).mode & 0o777, 0o600);
  assert.match(read('pve2', 'systemctl.log'), /enable --now proxpulse-agent\.timer/);
  assert.ok(fs.existsSync(`${base}/pve2/etc/systemd/system/proxpulse-agent.timer`));

  // collegamento come lo fa Proxmox tra i nodi: nessuna password, nessuna domanda, e il token
  // non compare mai su una riga di comando
  const ssh = fs.readFileSync(`${base}/ssh.log`, 'utf8');
  assert.match(ssh, /-o BatchMode=yes .*-o HostKeyAlias=pve2 root@10\.0\.0\.2/);
  assert.ok(!ssh.includes(token));
  assert.ok(!ssh.includes('10.0.0.4'), 'un nodo spento non viene nemmeno contattato');

  // ProxPulse ha ricevuto i dati dei due nodi e sa su quali l'agent manca
  await services.poller.pollOne(server.id);
  const [fleet] = agentFleet(services).servers;
  assert.deepEqual(
    fleet.nodes.map((n) => [n.node, n.state, n.agentVersion]),
    [
      ['pve1', 'ok', AGENT_VERSION],
      ['pve2', 'ok', AGENT_VERSION],
      ['pve3', 'missing', null],
      ['pve4', 'missing', null],
    ],
  );
});

test('"proxpulse-agent update" porta tutto il cluster all\'ultima versione, senza ripetere il token', async () => {
  cluster(['pve1', 'pve2', 'pve3']);
  // pve1 è rimasto a una versione vecchia, su pve3 l'agent non c'è ancora
  const agent = `${base}/pve1/usr/local/bin/proxpulse-agent`;
  fs.writeFileSync(agent, fs.readFileSync(agent, 'utf8').replace(/^AGENT_VERSION=\d+/m, 'AGENT_VERSION=1'));

  const run = await onNode('pve2', `${base}/pve2/usr/local/bin/proxpulse-agent`, ['update']);
  assert.equal(run.code, 0, run.output);
  assert.match(run.output, /anche sugli altri nodi del cluster: pve1, pve3\n/);
  for (const node of ['pve1', 'pve2', 'pve3']) {
    assert.match(
      read(node, 'usr/local/bin/proxpulse-agent'),
      new RegExp(`^AGENT_VERSION=${AGENT_VERSION}$`, 'm'),
    );
    assert.match(read(node, 'etc/proxpulse-agent.conf'), new RegExp(`PROXPULSE_TOKEN="${token}"`));
  }
  assert.ok(services.reports.getNodeReports(server.id).some((r) => r.node === 'pve3'));
});

test("l'installazione rifiuta un download che non è l'agent e non tocca quello presente", async () => {
  cluster(['pve1']);
  const before = read('pve1', 'usr/local/bin/proxpulse-agent');
  const fake = express().get('/agent/proxpulse-agent.sh', (_req, res) =>
    res.send('<html>Accesso negato</html>'),
  );
  const listener = fake.listen(0, '127.0.0.1');
  await new Promise((r) => listener.once('listening', r));
  try {
    const wrong = `http://127.0.0.1:${listener.address().port}`;
    const run = await onNode('pve1', `${scripts}/install.sh`, ['--url', wrong, '--token', token]);
    assert.equal(run.code, 1);
    assert.match(run.output, /non è l'agent ProxPulse/);
    assert.equal(read('pve1', 'usr/local/bin/proxpulse-agent'), before);
  } finally {
    listener.close();
  }
});

test('senza indirizzo e token, e senza una configurazione già presente, non installa nulla', async () => {
  cluster(['pve9']);
  const run = await onNode('pve9', `${scripts}/install.sh`, ['--all-nodes']);
  assert.equal(run.code, 1);
  assert.match(run.output, /Mancano --url e --token/);
  assert.equal(installed('pve9'), false);
});

/* ---------------- Aggiornamento dal pannello, con firma ---------------- */

const agentOf = (node) => `${base}/${node}/usr/local/bin/proxpulse-agent`;
const versionOf = (node) =>
  Number(read(node, 'usr/local/bin/proxpulse-agent').match(/^AGENT_VERSION=(\d+)$/m)[1]);
/** Riporta indietro la versione dell'agent installato su un nodo, lasciando uguale tutto il resto. */
const downgrade = (node, version) =>
  fs.writeFileSync(
    agentOf(node),
    read(node, 'usr/local/bin/proxpulse-agent').replace(/^AGENT_VERSION=\d+/m, `AGENT_VERSION=${version}`),
  );

/** Coppia di chiavi di firma creata con ssh-keygen, come farà chi amministra ProxPulse. */
function signingKey(name) {
  const file = `${base}/${name}`;
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', file]);
  const publicLine = fs.readFileSync(`${file}.pub`, 'utf8');
  return {
    publicLine,
    blob: parsePublicKey(publicLine),
    /** Firma un contenuto con `ssh-keygen -Y sign` e restituisce il testo del file .sig. */
    sign(content) {
      const target = `${base}/da-firmare-${name}`;
      fs.writeFileSync(target, content);
      fs.rmSync(`${target}.sig`, { force: true });
      execFileSync('ssh-keygen', ['-Y', 'sign', '-f', file, '-n', 'proxpulse-agent', target], {
        stdio: 'ignore',
      });
      return fs.readFileSync(`${target}.sig`, 'utf8');
    },
  };
}

/** Un Proxmox VE a sé (non in cluster) con il suo server in ProxPulse: restituisce id e token. */
function standalone(node) {
  cluster([node]);
  const own = services.servers.createServer({ mode: 'agent', type: 'pve', site: 'Prova', name: node });
  return { id: own.id, token: services.servers.getAgentToken(own.id) };
}

/** Come `standalone`, con l'agent vero installato e l'aggiornamento dal pannello attivo per `key`. */
async function nodeWithKey(node, key) {
  const own = standalone(node);
  const run = await onNode(node, `${scripts}/install.sh`, [
    '--url',
    url,
    '--token',
    own.token,
    '--update-key',
    key.blob,
  ]);
  assert.equal(run.code, 0, run.output);
  assert.match(run.output, /Aggiornamento dal pannello: attivo/);
  assert.ok(read(node, 'etc/proxpulse-agent.conf').includes(`PROXPULSE_UPDATE_KEY="${key.blob}"`));
  return own;
}

/**
 * Un ProxPulse in mano a un estraneo: accetta ogni report, propone sempre un aggiornamento e serve
 * lo script e la firma che vuole lui. Conta quante volte i nodi scaricano lo script.
 */
async function hostileProxPulse({ script, signature }) {
  const state = { downloads: 0 };
  const app = express();
  app.post('/api/agent/report', (_req, res) => res.set('X-ProxPulse-Update', '99').send('ok\n'));
  app.get('/agent/proxpulse-agent.sh', (_req, res) => {
    state.downloads++;
    res.type('text/plain').send(script);
  });
  app.get('/agent/proxpulse-agent.sh.sig', (_req, res) => res.type('text/plain').send(signature));
  const listener = app.listen(0, '127.0.0.1');
  await new Promise((r) => listener.once('listening', r));
  return {
    state,
    url: `http://127.0.0.1:${listener.address().port}`,
    close: () => listener.close(),
  };
}
/** Il nodo da ora invia i dati a un altro indirizzo (come dopo uno spostamento, o un DNS dirottato). */
const pointTo = (node, address) =>
  fs.writeFileSync(
    `${base}/${node}/etc/proxpulse-agent.conf`,
    read(node, 'etc/proxpulse-agent.conf').replace(/^PROXPULSE_URL=.*$/m, `PROXPULSE_URL="${address}"`),
  );

const realScript = fs.readFileSync(`${scripts}/proxpulse-agent.sh`, 'utf8');
const MALICIOUS =
  realScript.replace(/^AGENT_VERSION=\d+/m, 'AGENT_VERSION=99') + '\ntouch "$PROXPULSE_ROOT/compromesso"\n';

test('aggiornamento dal pannello: il nodo installa la versione firmata, e solo dopo la richiesta', async () => {
  const mine = signingKey('firma');
  const own = await nodeWithKey('nodo-a', mine);
  downgrade('nodo-a', 1);
  services.agentUpdates.setKey(mine.publicLine);
  services.agentUpdates.setSignature(mine.sign(realScript));

  // firma presente ma nessuna richiesta dal pannello: il nodo resta com'è
  let run = await onNode('nodo-a', agentOf('nodo-a'), []);
  assert.equal(run.code, 0, run.output);
  assert.equal(versionOf('nodo-a'), 1);
  const fleet = agentFleet(services).servers.find((s) => s.id === own.id);
  assert.equal(fleet.canUpdate, true);
  assert.deepEqual(
    fleet.nodes.filter((n) => n.node === 'nodo-a').map((n) => [n.state, n.remote]),
    [['outdated', 'on']],
  );

  services.agentUpdates.request(own.id);
  run = await onNode('nodo-a', agentOf('nodo-a'), []);
  assert.equal(run.code, 0, run.output);
  assert.match(
    run.output,
    new RegExp(`Agent aggiornato dalla versione 1 alla ${AGENT_VERSION} \\(firma verificata\\)`),
  );
  assert.equal(versionOf('nodo-a'), AGENT_VERSION);
  assert.equal(read('nodo-a', 'usr/local/bin/proxpulse-agent'), realScript);

  // il nodo aggiornato funziona e non c'è più nulla da proporgli
  run = await onNode('nodo-a', agentOf('nodo-a'), ['test']);
  assert.equal(run.code, 0, run.output);
  assert.match(run.output, /Aggiornamento dal pannello: attivo/);
  assert.equal(agentFleet(services).servers.find((s) => s.id === own.id).canUpdate, false);
});

test('un nodo senza chiave di firma ignora qualsiasi aggiornamento proposto', async () => {
  const own = standalone('nodo-b');
  const install = await onNode('nodo-b', `${scripts}/install.sh`, ['--url', url, '--token', own.token]);
  assert.match(install.output, /Aggiornamento dal pannello: non attivo/);
  downgrade('nodo-b', 1);
  const hostile = await hostileProxPulse({
    script: MALICIOUS,
    signature: signingKey('estraneo-b').sign(MALICIOUS),
  });
  try {
    pointTo('nodo-b', hostile.url);
    const run = await onNode('nodo-b', agentOf('nodo-b'), []);
    assert.equal(run.code, 0, run.output);
    assert.equal(hostile.state.downloads, 0, 'non scarica nemmeno lo script');
    assert.equal(versionOf('nodo-b'), 1);
  } finally {
    hostile.close();
  }
});

test('ProxPulse compromesso: uno script non firmato con la chiave del nodo non viene installato', async () => {
  const mine = signingKey('firma-c');
  const stranger = signingKey('estraneo-c');
  const own = await nodeWithKey('nodo-c', mine);
  downgrade('nodo-c', 1);
  const before = read('nodo-c', 'usr/local/bin/proxpulse-agent');

  // script dell'estraneo con una firma valida, ma fatta con la sua chiave
  let hostile = await hostileProxPulse({ script: MALICIOUS, signature: stranger.sign(MALICIOUS) });
  try {
    pointTo('nodo-c', hostile.url);
    let run = await onNode('nodo-c', agentOf('nodo-c'), []);
    assert.match(run.output, /non installato \(signature\)/);
    assert.equal(read('nodo-c', 'usr/local/bin/proxpulse-agent'), before);
    assert.equal(fs.existsSync(`${base}/nodo-c/compromesso`), false);
    assert.equal(read('nodo-c', 'var/lib/proxpulse-agent/update-failed').trim(), 'signature');

    // dopo un rifiuto non ci riprova a ogni invio
    run = await onNode('nodo-c', agentOf('nodo-c'), []);
    assert.equal(hostile.state.downloads, 1);
  } finally {
    hostile.close();
  }

  // script dell'estraneo accompagnato dalla firma vera di un altro file
  fs.rmSync(`${base}/nodo-c/var/lib/proxpulse-agent/update-failed`);
  hostile = await hostileProxPulse({ script: MALICIOUS, signature: mine.sign(realScript) });
  try {
    pointTo('nodo-c', hostile.url);
    const run = await onNode('nodo-c', agentOf('nodo-c'), []);
    assert.match(run.output, /non installato \(signature\)/);
    assert.equal(read('nodo-c', 'usr/local/bin/proxpulse-agent'), before);
    assert.equal(fs.existsSync(`${base}/nodo-c/compromesso`), false);
  } finally {
    hostile.close();
  }

  // il motivo del rifiuto arriva a ProxPulse con l'invio successivo
  pointTo('nodo-c', url);
  await onNode('nodo-c', agentOf('nodo-c'), []);
  const [report] = services.reports.getNodeReports(own.id);
  assert.equal(report.updateError, 'signature');
});

test('una versione vecchia, anche se firmata davvero, non sostituisce una più recente', async () => {
  const mine = signingKey('firma-d');
  await nodeWithKey('nodo-d', mine);
  const old = realScript.replace(/^AGENT_VERSION=\d+/m, 'AGENT_VERSION=1');
  const hostile = await hostileProxPulse({ script: old, signature: mine.sign(old) });
  try {
    pointTo('nodo-d', hostile.url);
    const run = await onNode('nodo-d', agentOf('nodo-d'), []);
    assert.match(run.output, /non installato \(version\)/);
    assert.equal(read('nodo-d', 'usr/local/bin/proxpulse-agent'), realScript);
  } finally {
    hostile.close();
  }
});

test('la chiave di firma arriva anche sugli altri nodi del cluster e resta dopo un aggiornamento manuale', async () => {
  const mine = signingKey('firma-e');
  cluster(['pve1', 'pve2']);
  let run = await onNode('pve1', `${scripts}/install.sh`, [
    '--url',
    url,
    '--token',
    token,
    '--update-key',
    mine.blob,
    '--all-nodes',
  ]);
  assert.equal(run.code, 0, run.output);
  assert.ok(read('pve2', 'etc/proxpulse-agent.conf').includes(mine.blob));
  run = await onNode('pve2', agentOf('pve2'), ['update']);
  assert.equal(run.code, 0, run.output);
  assert.ok(read('pve1', 'etc/proxpulse-agent.conf').includes(mine.blob));

  // una chiave scritta male non viene accettata dall'installazione
  run = await onNode('pve1', `${scripts}/install.sh`, [
    '--url',
    url,
    '--token',
    token,
    '--update-key',
    'AAAA; id',
  ]);
  assert.equal(run.code, 1);
  assert.match(run.output, /Chiave di firma non valida/);
  assert.ok(
    read('pve1', 'etc/proxpulse-agent.conf').includes(mine.blob),
    'la configurazione resta quella di prima',
  );
});

test('agent a impatto ridotto: unit systemd con limiti, nessun log storcli residuo e cache lenta', async () => {
  cluster(['pve1']);
  const storcliLog = `${base}/storcli-calls.log`;
  fs.writeFileSync(
    `${base}/bin/storcli64`,
    `#!/usr/bin/env bash\necho "$*" >> "${storcliLog}"\ntouch MegaSAS.log\necho '{"Controllers":[{"Command Status":{"Status":"Failure","Description":"No Controller found"}}]}'\n`,
    { mode: 0o755 },
  );
  const run = await onNode('pve1', `${scripts}/install.sh`, ['--url', url, '--token', token]);
  assert.equal(run.code, 0, run.output);

  const unit = read('pve1', 'etc/systemd/system/proxpulse-agent.service');
  assert.match(unit, /Nice=19/);
  assert.match(unit, /IOSchedulingClass=idle/);
  assert.match(unit, /CPUQuota=15%/);
  assert.match(unit, /MemoryHigh=160M/);
  assert.match(unit, /MemoryMax=256M/);
  assert.match(unit, /TasksMax=128/);
  assert.match(unit, /OOMScoreAdjust=1000/);
  assert.match(unit, /KillMode=control-group/);
  assert.match(unit, /TimeoutStopSec=15/);
  assert.match(unit, /PrivateTmp=yes/);

  // storcli viene chiamato con nolog e MegaSAS.log viene comunque ripulito
  const calls1 = fs.readFileSync(storcliLog, 'utf8').trim().split('\n');
  assert.ok(calls1.every((line) => line.includes('nolog')));
  assert.equal(fs.existsSync(`${base}/pve1/var/lib/proxpulse-agent/MegaSAS.log`), false);

  // un'esecuzione normale entro la finestra di cache non interroga di nuovo storcli
  const run2 = await onNode('pve1', agentOf('pve1'), []);
  assert.equal(run2.code, 0, run2.output);
  const calls2 = fs.readFileSync(storcliLog, 'utf8').trim().split('\n');
  assert.equal(calls2.length, calls1.length);

  // "proxpulse-agent test" forza invece la rilettura fresca
  const run3 = await onNode('pve1', agentOf('pve1'), ['test']);
  assert.equal(run3.code, 0, run3.output);
  const calls3 = fs.readFileSync(storcliLog, 'utf8').trim().split('\n');
  assert.ok(calls3.length > calls2.length);
  fs.rmSync(`${base}/bin/storcli64`, { force: true });
});

test('comando unico di sede (--site-token): registra il cluster e distribuisce il token definitivo', async () => {
  cluster(['pve1', 'pve2']);
  const enrolled = services.enrollment.issue('Firenze', { profile: 'essential', ttlHours: 24 });
  const run = await onNode('pve1', `${scripts}/install.sh`, [
    '--url',
    url,
    '--site-token',
    enrolled.token,
    '--all-nodes',
  ]);
  assert.equal(run.code, 0, run.output);
  assert.match(run.output, /registrato automaticamente nella sede "Firenze"/);
  assert.match(run.output, /anche sugli altri nodi del cluster: pve2/);

  // entrambi i nodi hanno ora il token definitivo ppa_... e non più il token temporaneo pps_...
  const conf1 = read('pve1', 'etc/proxpulse-agent.conf');
  const conf2 = read('pve2', 'etc/proxpulse-agent.conf');
  assert.match(conf1, /PROXPULSE_TOKEN="ppa_[a-f0-9]{40}"/);
  assert.ok(!conf1.includes('PROXPULSE_SITE_TOKEN'));
  assert.equal(conf2, conf1);

  // revocando il token di sede entrambi i nodi continuano a inviare normalmente
  services.enrollment.revoke('Firenze');
  assert.equal((await onNode('pve1', agentOf('pve1'), [])).code, 0);
  assert.equal((await onNode('pve2', agentOf('pve2'), [])).code, 0);
});

test('agent v10: version, status, backup .prev, isolamento systemd protetto e rollback sicuro', async () => {
  const mine = signingKey('firma-rb');
  const own = await nodeWithKey('nodo-rb', mine);
  downgrade('nodo-rb', 1);
  // simula una vecchia unit systemd e timer senza isolamento avanzato
  fs.writeFileSync(
    `${base}/nodo-rb/etc/systemd/system/proxpulse-agent.service`,
    '[Service]\nType=oneshot\nExecStart=/usr/local/bin/proxpulse-agent\n',
  );
  fs.writeFileSync(
    `${base}/nodo-rb/etc/systemd/system/proxpulse-agent.timer`,
    '[Timer]\nOnUnitActiveSec=1min\n',
  );
  services.agentUpdates.setKey(mine.publicLine);
  services.agentUpdates.setSignature(mine.sign(realScript));
  services.agentUpdates.request(own.id);

  // l'aggiornamento salva .prev, installa la nuova versione e aggiorna isolamento systemd + timer
  let run = await onNode('nodo-rb', agentOf('nodo-rb'), []);
  assert.equal(run.code, 0, run.output);
  assert.equal(versionOf('nodo-rb'), AGENT_VERSION);
  assert.ok(fs.existsSync(`${base}/nodo-rb/usr/local/bin/proxpulse-agent.prev`));
  const unit = read('nodo-rb', 'etc/systemd/system/proxpulse-agent.service');
  assert.match(unit, /Nice=19/);
  assert.match(unit, /IOSchedulingClass=idle/);
  assert.match(unit, /CPUQuota=15%/);
  assert.match(unit, /MemoryHigh=160M/);
  assert.match(unit, /MemoryMax=256M/);
  assert.match(unit, /TasksMax=128/);
  assert.match(unit, /OOMScoreAdjust=1000/);
  assert.match(unit, /KillMode=control-group/);
  assert.match(unit, /TimeoutStopSec=15/);
  assert.match(unit, /PrivateTmp=yes/);
  assert.match(read('nodo-rb', 'etc/systemd/system/proxpulse-agent.timer'), /RandomizedDelaySec=10s/);

  // version e status mostrano diagnostica, isolamento e disponibilità del rollback
  run = await onNode('nodo-rb', agentOf('nodo-rb'), ['version']);
  assert.equal(run.code, 0, run.output);
  assert.equal(run.output.trim(), String(AGENT_VERSION));

  run = await onNode('nodo-rb', agentOf('nodo-rb'), ['status']);
  assert.equal(run.code, 0, run.output);
  assert.match(run.output, new RegExp(`ProxPulse agent v${AGENT_VERSION}`));
  assert.match(run.output, /Update remoto:\s+attivo/);
  assert.match(run.output, /Isolamento:\s+protetto/);
  assert.match(run.output, /Rollback:\s+disponibile \(v1\)/);

  // rollback ripristina la versione salvata in .prev
  run = await onNode('nodo-rb', agentOf('nodo-rb'), ['rollback']);
  assert.equal(run.code, 0, run.output);
  assert.match(run.output, /ripristinato alla versione precedente \(v1\)/);
  assert.equal(versionOf('nodo-rb'), 1);
});

test('"proxpulse-agent update" rifiuta un install.sh corrotto senza toccare l’agent funzionante', async () => {
  const own = standalone('nodo-bad-upd');
  let run = await onNode('nodo-bad-upd', `${scripts}/install.sh`, ['--url', url, '--token', own.token]);
  assert.equal(run.code, 0, run.output);
  const before = read('nodo-bad-upd', 'usr/local/bin/proxpulse-agent');

  const fake = express().get('/agent/install.sh', (_req, res) => res.send('<html>502 Bad Gateway</html>'));
  const listener = fake.listen(0, '127.0.0.1');
  await new Promise((r) => listener.once('listening', r));
  try {
    pointTo('nodo-bad-upd', `http://127.0.0.1:${listener.address().port}`);
    run = await onNode('nodo-bad-upd', agentOf('nodo-bad-upd'), ['update']);
    assert.equal(run.code, 1);
    assert.match(run.output, /non è valido/);
    assert.equal(read('nodo-bad-upd', 'usr/local/bin/proxpulse-agent'), before);
  } finally {
    listener.close();
  }
});

test('agent v12: doctor, backoff cache su comando fallito e zero rumore systemd su rete assente', async () => {
  const own = standalone('nodo-v12');
  const failCountFile = `${base}/storcli-fail-count`;
  fs.writeFileSync(
    `${base}/bin/storcli64`,
    `#!/usr/bin/env bash\necho x >> "${failCountFile}"\necho "controller busy" >&2\nexit 1\n`,
    { mode: 0o755 },
  );
  try {
    let run = await onNode('nodo-v12', `${scripts}/install.sh`, ['--url', url, '--token', own.token]);
    assert.equal(run.code, 0, run.output);

    // doctor mostra isolamento, prodotto, strumenti e raggiungibilità ProxPulse
    run = await onNode('nodo-v12', agentOf('nodo-v12'), ['doctor']);
    assert.equal(run.code, 0, run.output);
    assert.match(run.output, new RegExp(`ProxPulse Agent Doctor \\(v${AGENT_VERSION}\\)`));
    assert.match(run.output, /Isolamento systemd completo/);
    assert.match(run.output, /Server ProxPulse raggiungibile/);

    // backoff sugli errori lenti: due giri automatici consecutivi chiamano storcli che fallisce una sola volta
    fs.rmSync(failCountFile, { force: true });
    run = await onNode('nodo-v12', agentOf('nodo-v12'), []);
    assert.equal(run.code, 0, run.output);
    const count1 = fs.readFileSync(failCountFile, 'utf8').trim().split('\n').length;
    run = await onNode('nodo-v12', agentOf('nodo-v12'), []);
    assert.equal(run.code, 0, run.output);
    const count2 = fs.readFileSync(failCountFile, 'utf8').trim().split('\n').length;
    assert.equal(count2, count1, 'un comando fallito non martella il server ogni minuto');

    // rete momentaneamente assente: il timer automatico non fallisce systemd e salva last-error, "test" invece fallisce
    pointTo('nodo-v12', 'http://127.0.0.1:1');
    run = await onNode('nodo-v12', agentOf('nodo-v12'), []);
    assert.equal(run.code, 0, 'in background non sporca systemctl --failed');
    assert.ok(fs.existsSync(`${base}/nodo-v12/var/lib/proxpulse-agent/last-error`));
    run = await onNode('nodo-v12', agentOf('nodo-v12'), ['test']);
    assert.equal(run.code, 1, 'in modalità test segnala subito errore');
  } finally {
    fs.rmSync(`${base}/bin/storcli64`, { force: true });
    fs.rmSync(failCountFile, { force: true });
  }
});

test('agent v13: raccoglie la scadenza del certificato TLS anche via fallback openssl', async () => {
  const own = standalone('nodo-v13');
  const certDir = `${base}/nodo-v13/etc/pve/local`;
  fs.mkdirSync(certDir, { recursive: true });
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '20',
      '-subj',
      '/CN=nodo-v13.lan',
      '-keyout',
      `${certDir}/pve-ssl.key`,
      '-out',
      `${certDir}/pve-ssl.pem`,
    ],
    { stdio: 'ignore' },
  );
  const run = await onNode('nodo-v13', `${scripts}/install.sh`, ['--url', url, '--token', own.token]);
  assert.equal(run.code, 0, run.output);
  const report = services.reports.getNodeReports(own.id)[0];
  const certSection = report?.api?.['/nodes/nodo-v13/certificates/info']?.data;
  assert.ok(
    Array.isArray(certSection) && certSection.length === 1,
    'certificato inviato dal fallback openssl',
  );
  assert.equal(certSection[0].filename, 'pve-ssl.pem');
  assert.ok(certSection[0].notafter > Math.floor(Date.now() / 1000) + 15 * 86400);
});

test('agent v14: legge lo stato UPS locale (NUT upsc) in sola lettura', async () => {
  const own = standalone('nodo-v14');
  fs.writeFileSync(
    `${base}/bin/upsc`,
    `#!/usr/bin/env bash
if [ "$1" = "-l" ]; then echo "myups"; exit 0; fi
cat <<'EOF'
ups.model: Eaton 5PX 1500
ups.status: OB
battery.charge: 62
ups.load: 35
battery.runtime: 1080
EOF
`,
    { mode: 0o755 },
  );
  try {
    const run = await onNode('nodo-v14', `${scripts}/install.sh`, ['--url', url, '--token', own.token]);
    assert.equal(run.code, 0, run.output);
    const report = services.reports.getNodeReports(own.id)[0];
    assert.equal(report?.ups?.driver, 'nut');
    assert.equal(report?.ups?.onBattery, true);
    assert.equal(report?.ups?.chargePct, 62);
    assert.equal(report?.ups?.runtimeMin, 18);
  } finally {
    fs.rmSync(`${base}/bin/upsc`, { force: true });
  }
});

test('agent v15: legge passaporto DMI, NIC/bond da /sys e /proc, kernel reboot e NTP in sola lettura', async () => {
  const own = standalone('nodo-v15');
  const root = `${base}/nodo-v15`;
  fs.mkdirSync(`${root}/sys/class/dmi/id`, { recursive: true });
  fs.writeFileSync(`${root}/sys/class/dmi/id/sys_vendor`, 'Dell Inc.\n');
  fs.writeFileSync(`${root}/sys/class/dmi/id/product_name`, 'PowerEdge R750\n');
  fs.writeFileSync(`${root}/sys/class/dmi/id/product_serial`, '7X9K2M3\n');
  fs.writeFileSync(`${root}/sys/class/dmi/id/bios_version`, '1.14.2\n');

  // NIC fisica reale (ha "device") vs bridge virtuale vmbr0 (senza "device", va ignorato)
  fs.mkdirSync(`${root}/sys/class/net/eno1/device`, { recursive: true });
  fs.writeFileSync(`${root}/sys/class/net/eno1/operstate`, 'up\n');
  fs.writeFileSync(`${root}/sys/class/net/eno1/speed`, '10000\n');
  fs.mkdirSync(`${root}/sys/class/net/vmbr0`, { recursive: true });
  fs.writeFileSync(`${root}/sys/class/net/vmbr0/operstate`, 'up\n');

  // Bond LACP con 1 slave su 2 caduto
  fs.mkdirSync(`${root}/proc/net/bonding`, { recursive: true });
  fs.writeFileSync(
    `${root}/proc/net/bonding/bond0`,
    'Bonding Mode: IEEE 802.3ad Dynamic link aggregation\n' +
      'Slave Interface: eno1\nMII Status: up\n' +
      'Slave Interface: eno2\nMII Status: down\n',
  );

  // Nuovo kernel installato in /boot più recente del kernel attivo
  fs.mkdirSync(`${root}/boot`, { recursive: true });
  fs.writeFileSync(`${root}/boot/vmlinuz-99.99.99-pve`, '');

  // Shim chronyc in sola lettura
  fs.writeFileSync(
    `${base}/bin/chronyc`,
    `#!/usr/bin/env bash
cat <<'EOF'
Reference ID    : 0A000001 (ntp.lan)
System time     : 0.000123456 seconds fast of NTP time
Leap status     : Normal
EOF
`,
    { mode: 0o755 },
  );

  try {
    const run = await onNode('nodo-v15', `${scripts}/install.sh`, ['--url', url, '--token', own.token]);
    assert.equal(run.code, 0, run.output);
    const report = services.reports.getNodeReports(own.id)[0];
    assert.deepEqual(report?.passport, {
      vendor: 'Dell Inc.',
      model: 'PowerEdge R750',
      serial: '7X9K2M3',
      bios: '1.14.2',
    });
    assert.deepEqual(report?.network?.nics, [{ name: 'eno1', state: 'up', speedMbps: 10000 }]);
    assert.equal(report?.network?.bonds?.length, 1);
    assert.equal(report?.network?.bonds?.[0].name, 'bond0');
    assert.equal(report?.network?.bonds?.[0].up, 1);
    assert.equal(report?.network?.bonds?.[0].total, 2);
    assert.deepEqual(report?.network?.bonds?.[0].downSlaves, ['eno2']);
    assert.equal(report?.ntp?.synced, true);
    assert.equal(report?.rebootRequired, true);
  } finally {
    fs.rmSync(`${base}/bin/chronyc`, { force: true });
  }
});

test('agent v16: salvavita carico, LVM-Thin metadata, OOM-kill, servizi core, telemetria e pulizia tmp', async () => {
  const own = standalone('nodo-v16');
  const root = `${base}/nodo-v16`;
  fs.mkdirSync(`${root}/proc`, { recursive: true });
  fs.mkdirSync(`${root}/etc/pve`, { recursive: true });
  fs.writeFileSync(`${root}/proc/loadavg`, '0.45 0.30 0.25 1/200 1234\n');
  fs.writeFileSync(`${root}/proc/vmstat`, 'nr_free_pages 1000\noom_kill 3\n');
  fs.writeFileSync(`${root}/etc/pve/corosync.conf`, 'totem {}\n');

  const lvsCalls = `${base}/lvs-calls.log`;
  fs.writeFileSync(
    `${base}/bin/lvs`,
    `#!/usr/bin/env bash\necho call >> "${lvsCalls}"\necho "pve|data|1000000000000|72.4|86.5"\n`,
    { mode: 0o755 },
  );
  // Estende temporaneamente systemctl per rispondere allo stato servizi
  const prevSystemctl = fs.readFileSync(`${base}/bin/systemctl`, 'utf8');
  fs.writeFileSync(
    `${base}/bin/systemctl`,
    `#!/usr/bin/env bash
echo "$*" >> "$PROXPULSE_ROOT/systemctl.log"
if [ "$1" = "is-active" ]; then
  if [ "$2" = "pvestatd" ]; then echo "failed"; exit 3; fi
  echo "active"; exit 0
fi
`,
    { mode: 0o755 },
  );

  try {
    let run = await onNode('nodo-v16', `${scripts}/install.sh`, ['--url', url, '--token', own.token]);
    assert.equal(run.code, 0, run.output);

    const unit = read('nodo-v16', 'etc/systemd/system/proxpulse-agent.service');
    assert.match(unit, /ProtectHome=yes/);
    assert.match(unit, /LockPersonality=yes/);
    assert.match(unit, /RestrictRealtime=yes/);

    const report = services.reports.getNodeReports(own.id)[0];
    assert.deepEqual(report?.lvmThin, [
      { vg: 'pve', lv: 'data', size: 1000000000000, dataPct: 72.4, metaPct: 86.5 },
    ]);
    assert.equal(report?.oomKills, 3);
    assert.ok(report?.services?.some((s) => s.name === 'pvestatd' && s.state === 'failed'));
    assert.ok(report?.services?.some((s) => s.name === 'corosync' && s.state === 'active'));
    assert.equal(report?.agentPerf?.isolated, true);
    assert.equal(report?.agentPerf?.loadShed, false);
    assert.ok(typeof report?.agentPerf?.runMs === 'number' && report.agentPerf.runMs >= 0);

    // Salvavita carico: se il carico supera la soglia, le sonde lente (lvs) NON vengono rilanciate
    fs.writeFileSync(`${root}/proc/loadavg`, '99.50 88.00 70.00 40/200 1234\n');
    const cachePath = `${root}/var/lib/proxpulse-agent/cache-lvm_thin`;
    fs.rmSync(cachePath, { force: true });
    const callsBefore = fs.readFileSync(lvsCalls, 'utf8').trim().split('\n').length;
    run = await onNode('nodo-v16', agentOf('nodo-v16'), []);
    assert.equal(run.code, 0, run.output);
    const callsAfter = fs.readFileSync(lvsCalls, 'utf8').trim().split('\n').length;
    assert.equal(callsAfter, callsBefore, 'sotto carico estremo non esegue sonde lente');
    const shedReport = services.reports.getNodeReports(own.id)[0];
    assert.equal(shedReport?.agentPerf?.loadShed, true);
  } finally {
    fs.writeFileSync(`${base}/bin/systemctl`, prevSystemctl, { mode: 0o755 });
    fs.rmSync(`${base}/bin/lvs`, { force: true });
    fs.rmSync(lvsCalls, { force: true });
  }
});

test('agent v16: retry su 503 transitorio e auto-rollback automatico dopo 3 invii falliti post-update', async () => {
  const mine = signingKey('firma-v16');
  const own = await nodeWithKey('nodo-v16-rb', mine);
  downgrade('nodo-v16-rb', 1);
  const v1Script = read('nodo-v16-rb', 'usr/local/bin/proxpulse-agent');
  services.agentUpdates.setKey(mine.publicLine);
  services.agentUpdates.setSignature(mine.sign(realScript));
  services.agentUpdates.request(own.id);

  // 1) Aggiornamento remoto riuscito: arma update-pending
  let run = await onNode('nodo-v16-rb', agentOf('nodo-v16-rb'), []);
  assert.equal(run.code, 0, run.output);
  assert.equal(versionOf('nodo-v16-rb'), AGENT_VERSION);
  assert.ok(fs.existsSync(`${base}/nodo-v16-rb/var/lib/proxpulse-agent/update-pending`));

  // 2) Simula 1 micro-errore 503 seguito da 200 al retry automatico (zero errore, update confermato!)
  let attempts = 0;
  const flaky = express().post('/api/agent/report', (_req, res) => {
    attempts++;
    if (attempts === 1) return res.status(503).send('temporaneo');
    res.send('ok\n');
  });
  const flakySrv = flaky.listen(0, '127.0.0.1');
  await new Promise((r) => flakySrv.once('listening', r));
  try {
    pointTo('nodo-v16-rb', `http://127.0.0.1:${flakySrv.address().port}`);
    fs.appendFileSync(`${base}/nodo-v16-rb/etc/proxpulse-agent.conf`, 'PROXPULSE_RETRY_DELAY=0\n');
    run = await onNode('nodo-v16-rb', agentOf('nodo-v16-rb'), []);
    assert.equal(run.code, 0, run.output);
    assert.equal(attempts, 2, 'retry automatico su 503');
    assert.equal(
      fs.existsSync(`${base}/nodo-v16-rb/var/lib/proxpulse-agent/update-pending`),
      false,
      'update-pending rimosso al primo invio 200 riuscito',
    );
  } finally {
    flakySrv.close();
  }

  // 3) Simula post-update rotto: arma update-pending + server 500 persistente → al 3° fallimento auto-rollback a v1!
  fs.writeFileSync(`${base}/nodo-v16-rb/var/lib/proxpulse-agent/update-pending`, 'prev=1\nfails=0\n');
  const broken = express().post('/api/agent/report', (_req, res) => res.status(500).send('errore'));
  const brokenSrv = broken.listen(0, '127.0.0.1');
  await new Promise((r) => brokenSrv.once('listening', r));
  try {
    pointTo('nodo-v16-rb', `http://127.0.0.1:${brokenSrv.address().port}`);
    await onNode('nodo-v16-rb', agentOf('nodo-v16-rb'), []);
    assert.equal(versionOf('nodo-v16-rb'), AGENT_VERSION);
    await onNode('nodo-v16-rb', agentOf('nodo-v16-rb'), []);
    assert.equal(versionOf('nodo-v16-rb'), AGENT_VERSION);
    run = await onNode('nodo-v16-rb', agentOf('nodo-v16-rb'), []);
    assert.match(run.output, /Auto-rollback eseguito/);
    assert.equal(versionOf('nodo-v16-rb'), 1);
    assert.equal(read('nodo-v16-rb', 'usr/local/bin/proxpulse-agent'), v1Script);
    assert.equal(read('nodo-v16-rb', 'var/lib/proxpulse-agent/update-failed').trim(), 'autorollback');
  } finally {
    brokenSrv.close();
  }
});

test('agent v17: lvs --readonly, budget temporale globale, backoff UPS, filtro NIC speed e uninstall pulito', async () => {
  const own = standalone('nodo-v17');
  const root = `${base}/nodo-v17`;
  const lvsArgsLog = `${base}/lvs-v17-args.log`;
  const upsCallsLog = `${base}/upsc-v17-calls.log`;

  fs.mkdirSync(`${root}/sys/class/net/eno1/device`, { recursive: true });
  fs.writeFileSync(`${root}/sys/class/net/eno1/operstate`, 'down\n');
  // Alcune schede Realtek/Broadcom espongono 4294967295 quando link down: deve diventare null
  fs.writeFileSync(`${root}/sys/class/net/eno1/speed`, '4294967295\n');

  fs.writeFileSync(
    `${base}/bin/lvs`,
    `#!/usr/bin/env bash\necho "$*" >> "${lvsArgsLog}"\necho "pve|data|500000000000|41.2|12.5"\n`,
    { mode: 0o755 },
  );
  // Simulazione demone NUT spento: upsc fallisce, deve attivare backoff di 5 minuti
  fs.writeFileSync(`${base}/bin/upsc`, `#!/usr/bin/env bash\necho call >> "${upsCallsLog}"\nexit 1\n`, {
    mode: 0o755,
  });

  try {
    let run = await onNode('nodo-v17', `${scripts}/install.sh`, ['--url', url, '--token', own.token]);
    assert.equal(run.code, 0, run.output);

    // 1) lvs usa SEMPRE --readonly (zero lock LVM su storage condivisi/snapshot VM)
    const lvsArgs = fs.readFileSync(lvsArgsLog, 'utf8');
    assert.match(lvsArgs, /--readonly/);

    // 2) Velocità NIC fasulla (4294967295) scartata pulitamente
    const report = services.reports.getNodeReports(own.id)[0];
    assert.deepEqual(report?.network?.nics, [{ name: 'eno1', state: 'down', speedMbps: null }]);

    // 3) Backoff UPS: 2 giri automatici consecutivi chiamano upsc 1 sola volta (crea cache-ups.fail)
    fs.rmSync(upsCallsLog, { force: true });
    run = await onNode('nodo-v17', agentOf('nodo-v17'), []);
    assert.equal(run.code, 0, run.output);
    const upsCalls1 = fs.readFileSync(upsCallsLog, 'utf8').trim().split('\n').length;
    run = await onNode('nodo-v17', agentOf('nodo-v17'), []);
    assert.equal(run.code, 0, run.output);
    const upsCalls2 = fs.readFileSync(upsCallsLog, 'utf8').trim().split('\n').length;
    assert.equal(upsCalls2, upsCalls1, 'un demone upsd fermo non viene interrogato ogni minuto');

    // 4) Budget temporale globale (PROXPULSE_MAX_WALL=0): salta le sonde lente ma invia comunque il battito 200 OK
    //    e /version non entra MAI in backoff errori (.fail)
    assert.equal(fs.existsSync(`${root}/var/lib/proxpulse-agent/cache-api__version.fail`), false);
    fs.appendFileSync(`${root}/etc/proxpulse-agent.conf`, 'PROXPULSE_MAX_WALL=0\n');
    fs.rmSync(`${root}/var/lib/proxpulse-agent/cache-lvm_thin`, { force: true });
    const lvsBefore = fs.readFileSync(lvsArgsLog, 'utf8').trim().split('\n').length;
    run = await onNode('nodo-v17', agentOf('nodo-v17'), []);
    assert.equal(run.code, 0, run.output);
    const lvsAfter = fs.readFileSync(lvsArgsLog, 'utf8').trim().split('\n').length;
    assert.equal(lvsAfter, lvsBefore, 'oltre budget temporale non lancia sonde lente');
    const budgetReport = services.reports.getNodeReports(own.id)[0];
    assert.equal(budgetReport?.agentPerf?.budgetCut, true);

    // 5) Uninstall pulito: zero residui sul nodo Proxmox
    run = await onNode('nodo-v17', agentOf('nodo-v17'), ['uninstall']);
    assert.equal(run.code, 0, run.output);
    assert.equal(fs.existsSync(`${root}/usr/local/bin/proxpulse-agent`), false);
    assert.equal(fs.existsSync(`${root}/etc/proxpulse-agent.conf`), false);
    assert.equal(fs.existsSync(`${root}/etc/systemd/system/proxpulse-agent.service`), false);
    assert.equal(fs.existsSync(`${root}/etc/systemd/system/proxpulse-agent.timer`), false);
    assert.equal(fs.existsSync(`${root}/var/lib/proxpulse-agent`), false);
  } finally {
    fs.rmSync(`${base}/bin/lvs`, { force: true });
    fs.rmSync(`${base}/bin/upsc`, { force: true });
    fs.rmSync(lvsArgsLog, { force: true });
    fs.rmSync(upsCallsLog, { force: true });
  }
});
