import test from 'node:test';
import assert from 'node:assert/strict';
import { testServices } from '../testing/services.js';
import { validateServer } from './servers.js';
import { fullName } from '../../shared/servers.js';
import { parseAgentReport } from '../agent/report.js';

const report = (node, product, nodes) =>
  parseAgentReport(
    `===PP:meta===\nagent_version=4\nhostname=${node}\nproduct=${product}\n` +
      (nodes ? `===PP:api /nodes===\n${JSON.stringify(nodes.map((n) => ({ node: n })))}\n` : ''),
  );

test('sedi: più server nella stessa sede, nome normalizzato, rinomina e backup', () => {
  const { servers } = testServices();
  const add = (name, site, type = 'pve') => {
    const { errors, value } = validateServer({ name, site, type, mode: 'agent' });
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
  const keep = validateServer({ name: 'Cluster 1' }, cluster).value;
  assert.equal(servers.updateServer(cluster.id, keep).site, 'Milano');
  assert.equal(servers.updateServer(roma.id, validateServer({ site: '' }, roma).value).site, undefined);
  servers.updateServer(roma.id, validateServer({ site: 'Roma' }, roma).value);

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
  const { alerts } = testServices();
  const issue = { severity: 'critical', category: 'disk', message: 'Disco guasto', node: 'pve1' };
  const [open] = alerts.trackIssues({ id: 's1', name: 'Milano · Cluster' }, [issue]);
  assert.equal(open.server, 'Milano · Cluster');
  // sede rinominata: il problema già aperto prende il nuovo nome, senza nuove notifiche
  assert.deepEqual(alerts.trackIssues({ id: 's1', name: 'Milano Centro · Cluster' }, [issue]), []);
  assert.equal(alerts.getActiveIssues()[0].server, 'Milano Centro · Cluster');
});

test('comando usato sul server sbagliato: dati rifiutati invece di mescolarli', () => {
  const { reports } = testServices();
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

test('mdadm: i dischi software ereditano modello, seriale e temperatura dai dischi fisici Proxmox', async () => {
  const { servers, reports, poller } = testServices();
  const s = servers.createServer({ mode: 'agent', type: 'pve', site: 'Roma', name: 'MD' });
  const raw = [
    '===PP:meta===',
    'agent_version=8',
    'hostname=pve-md',
    'product=pve',
    '===PP:api /version===',
    '{"version":"8.3.2"}',
    '===PP:api /nodes===',
    '[{"node":"pve-md","status":"online"}]',
    '===PP:api /nodes/pve-md/disks/list===',
    JSON.stringify([
      {
        devpath: '/dev/sda',
        vendor: 'Samsung',
        model: '870 EVO',
        serial: 'SER-MD-1',
        size: 500 * 1024 ** 3,
        type: 'ssd',
        health: 'PASSED',
        wearout: 91,
      },
    ]),
    '===PP:disk_smart===',
    JSON.stringify([{ dev: '/dev/sda', temp: 34, reallocated: 0 }]),
    '===PP:mdstat===',
    'md0 : active raid1 sda1[0]\n      488253440 blocks super 1.2 [1/1] [U]',
  ].join('\n');
  reports.storeReport(s.id, parseAgentReport(raw));
  const snap = await poller.pollOne(s.id);
  assert.equal(snap.disks[0].temp, 34);
  const mdDrive = snap.hwraid[0].drives[0];
  assert.equal(mdDrive.slot, 'sda1');
  assert.equal(mdDrive.serial, 'SER-MD-1');
  assert.equal(mdDrive.model, 'Samsung 870 EVO');
  assert.equal(mdDrive.tempC, 34);
  assert.equal(mdDrive.wearout, 91);
});
