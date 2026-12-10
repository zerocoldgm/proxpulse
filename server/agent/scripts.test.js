import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import express from 'express';
import { agentScriptRoutes, agentReportRoutes } from '../routes/agent.js';
import { agentFleet } from '../core/agents.js';
import { AGENT_VERSION } from './report.js';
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
  app.use(agentScriptRoutes());
  app.use('/api', agentReportRoutes({ ...services, onReport: () => {} }));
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
  assert.equal(Number(script.match(/^AGENT_VERSION=(\d+)$/m)?.[1]), AGENT_VERSION);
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
