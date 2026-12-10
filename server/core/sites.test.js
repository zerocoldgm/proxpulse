import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-sites-'));
process.env.APP_SECRET = 'e'.repeat(64);

const servers = await import('./servers.js');
const alerts = await import('./alerts.js');
const reports = await import('../agent/reports.js');
const { fullName } = await import('../../shared/servers.js');
const { parseAgentReport } = await import('../agent/report.js');

const report = (node, product, nodes) =>
  parseAgentReport(
    `===PP:meta===\nagent_version=4\nhostname=${node}\nproduct=${product}\n` +
      (nodes ? `===PP:api /nodes===\n${JSON.stringify(nodes.map((n) => ({ node: n })))}\n` : ''),
  );

test('sedi: più server nella stessa sede, nome normalizzato, rinomina e backup', () => {
  const add = (name, site, type = 'pve') => {
    const { errors, value } = servers.validateServer({ name, site, type, mode: 'agent' });
    assert.deepEqual(errors, []);
    return servers.createServer(value);
  };
  const cluster = add('Cluster', '  Milano ');
  const backup = add('Backup', 'milano', 'pbs');
  const roma = add('PVE', 'Roma');
  const loose = add('Vecchio server', '');
  assert.equal(cluster.site, 'Milano');
  assert.equal(backup.site, 'Milano', 'stessa sede anche scritta in minuscolo');
  assert.equal(loose.site, undefined);
  assert.equal(fullName(backup), 'Milano · Backup');
  assert.equal(fullName(loose), 'Vecchio server');

  // modifica senza il campo sede: resta dov'era; con il campo vuoto: esce dalla sede
  const keep = servers.validateServer({ name: 'Cluster 1' }, cluster).value;
  assert.equal(servers.updateServer(cluster.id, keep).site, 'Milano');
  assert.equal(
    servers.updateServer(roma.id, servers.validateServer({ site: '' }, roma).value).site,
    undefined,
  );
  servers.updateServer(roma.id, servers.validateServer({ site: 'Roma' }, roma).value);

  assert.equal(servers.renameSite('Milano', 'Milano Centro'), 2);
  assert.deepEqual(
    servers
      .listServers()
      .filter((s) => s.site === 'Milano Centro')
      .map((s) => s.name),
    ['Cluster 1', 'Backup'],
  );
  // rinominare con il nome di un'altra sede le unisce
  assert.equal(servers.renameSite('roma', 'MILANO centro'), 0, 'il nome di origine va scritto esatto');
  assert.equal(servers.renameSite('Roma', 'milano centro'), 1);
  assert.equal(servers.getServer(roma.id).site, 'Milano Centro');
  assert.equal(servers.renameSite('Milano Centro', '  '), null);

  const exported = servers.exportServers();
  assert.equal(exported.find((s) => s.id === backup.id).site, 'Milano Centro');
  servers.replaceServers(exported);
  assert.equal(servers.getServer(backup.id).site, 'Milano Centro');
  assert.equal(servers.getServer(loose.id).site, undefined);
});

test('avvisi e notifiche usano il nome completo "Sede · Server"', () => {
  alerts._resetForTests({ clear: true });
  const issue = { severity: 'critical', category: 'disk', message: 'Disco guasto', node: 'pve1' };
  const [open] = alerts.trackIssues({ id: 's1', name: 'Milano · Cluster' }, [issue]);
  assert.equal(open.server, 'Milano · Cluster');
  // sede rinominata: il problema già aperto prende il nuovo nome, senza nuove notifiche
  assert.deepEqual(alerts.trackIssues({ id: 's1', name: 'Milano Centro · Cluster' }, [issue]), []);
  assert.equal(alerts.getActiveIssues()[0].server, 'Milano Centro · Cluster');
});

test('comando usato sul server sbagliato: dati rifiutati invece di mescolarli', () => {
  reports._resetForTests();
  // cluster: i nodi dello stesso cluster sono accettati
  reports.storeReport('c1', report('pve1', 'pve', ['pve1', 'pve2']));
  assert.equal(reports.reportConflict('c1', report('pve2', 'pve', ['pve1', 'pve2'])), null);
  assert.equal(reports.reportConflict('c1', report('pve1', 'pve', ['pve1', 'pve2'])), null, 'stesso nodo');
  // un Proxmox VE separato, o un Backup Server, con lo stesso comando
  assert.match(reports.reportConflict('c1', report('pve9', 'pve', ['pve9'])), /non fa parte del cluster/);
  assert.match(reports.reportConflict('c1', report('pbs1', 'pbs')), /appartiene al server Proxmox VE "pve1"/);
  // due Backup Server con lo stesso comando
  reports.storeReport('b1', report('pbs1', 'pbs'));
  assert.match(reports.reportConflict('b1', report('pbs2', 'pbs')), /già usato dal Backup Server "pbs1"/);
  assert.equal(reports.reportConflict('b1', report('pbs1', 'pbs')), null);
  // server sostituito: dopo che il vecchio ha smesso di inviare, il nuovo viene accettato
  reports.storeReport('b1', report('pbs1', 'pbs'), new Date(Date.now() - 60 * 60 * 1000));
  assert.equal(reports.reportConflict('b1', report('pbs2', 'pbs')), null);
  // primo invio su un server nuovo: nessun confronto possibile
  assert.equal(reports.reportConflict('nuovo', report('x', 'pbs')), null);
});
