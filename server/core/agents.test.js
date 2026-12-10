import test from 'node:test';
import assert from 'node:assert/strict';
import { testServices } from '../testing/services.js';
import { agentFleet } from './agents.js';
import { AGENT_VERSION, SELF_UPDATE_SINCE, parseAgentReport } from '../agent/report.js';

const CLUSTER = ['pve1', 'pve2', 'pve3'];
const OFF = new Set();
const report = (node, version) =>
  parseAgentReport(
    `===PP:meta===\nagent_version=${version}\nhostname=${node}\nproduct=pve\npve=pve-manager/8.3.2\n` +
      `===PP:api /version===\n{"version":"8.3.2"}\n` +
      `===PP:api /nodes===\n${JSON.stringify(CLUSTER.map((n) => ({ node: n, status: OFF.has(n) ? 'offline' : 'online' })))}\n`,
  );
const AN_HOUR_AGO = new Date(Date.now() - 3600 * 1000);

test('agent di un cluster: versione, nodi fermi, nodi senza agent e come sistemarli', async () => {
  const services = testServices();
  const { servers, reports, poller } = services;
  const cluster = servers.createServer({ mode: 'agent', type: 'pve', site: 'Milano', name: 'Cluster' });
  const fleetOf = async () => {
    await poller.pollOne(cluster.id);
    const fleet = agentFleet(services);
    assert.equal(fleet.latest, AGENT_VERSION);
    return fleet.servers[0];
  };
  const states = (s) => Object.fromEntries(s.nodes.map((n) => [n.node, n.state]));

  // nessun invio: niente nodi, niente da sistemare
  let s = await fleetOf();
  assert.deepEqual([s.nodes, s.updateFrom, s.needsCommand], [[], null, false]);

  // un nodo con un agent che non sa aggiornarsi da solo: serve il comando completo,
  // e gli altri nodi del cluster risultano senza agent
  reports.storeReport(cluster.id, report('pve1', SELF_UPDATE_SINCE - 1));
  s = await fleetOf();
  assert.deepEqual(states(s), { pve1: 'outdated', pve2: 'missing', pve3: 'missing' });
  assert.deepEqual([s.updateFrom, s.needsCommand], [null, true]);
  assert.deepEqual(
    s.nodes.map((n) => [n.agentVersion, n.system]),
    [
      [SELF_UPDATE_SINCE - 1, 'pve-manager/8.3.2'],
      [null, ''],
      [null, ''],
    ],
  );

  // un nodo aggiornato basta a sistemare tutto il cluster con "proxpulse-agent update"
  reports.storeReport(cluster.id, report('pve2', AGENT_VERSION));
  s = await fleetOf();
  assert.deepEqual(states(s), { pve1: 'outdated', pve2: 'ok', pve3: 'missing' });
  assert.deepEqual([s.updateFrom, s.needsCommand], ['pve2', false]);

  // se l'unico nodo senza agent è spento, per ora non c'è nulla da lanciare
  OFF.add('pve3');
  reports.storeReport(cluster.id, report('pve1', AGENT_VERSION));
  reports.storeReport(cluster.id, report('pve2', AGENT_VERSION));
  s = await fleetOf();
  assert.deepEqual(states(s), { pve1: 'ok', pve2: 'ok', pve3: 'missing' });
  assert.deepEqual([s.nodes[2].off, s.updateFrom, s.needsCommand], [true, null, false]);
  OFF.clear();

  // tutti aggiornati, ma uno ha smesso di inviare: non c'è nulla da lanciare, il nodo è fermo
  reports.storeReport(cluster.id, report('pve1', AGENT_VERSION));
  reports.storeReport(cluster.id, report('pve3', AGENT_VERSION), AN_HOUR_AGO);
  s = await fleetOf();
  assert.deepEqual(states(s), { pve1: 'ok', pve2: 'ok', pve3: 'stale' });
  assert.deepEqual([s.updateFrom, s.needsCommand], [null, false]);
});

test('collegamento diretto: i nodi senza agent non sono un problema', async () => {
  const services = testServices();
  const direct = services.servers.createServer({
    mode: 'api',
    type: 'pve',
    name: 'Diretto',
    host: '192.0.2.10',
    port: 8006,
    tokenId: 'root@pam!pp',
    tokenSecret: 'segreto',
  });
  services.reports.storeReport(direct.id, report('pve1', AGENT_VERSION));
  const [s] = agentFleet(services).servers;
  assert.deepEqual(
    s.nodes.map((n) => [n.node, n.state]),
    [['pve1', 'ok']],
  );
  assert.equal(s.needsCommand, false);
  assert.doesNotMatch(JSON.stringify(s), /segreto|Enc"|Hash"/, 'nessun segreto nella risposta');
});
