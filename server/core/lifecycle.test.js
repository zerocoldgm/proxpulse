import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-life-'));
process.env.DATA_DIR = dir;
process.env.APP_SECRET = '1'.repeat(64);

const servers = await import('./servers.js');
const alerts = await import('./alerts.js');
const maintenance = await import('./maintenance.js');
const metrics = await import('./metrics.js');
const reports = await import('../agent/reports.js');
const lifecycle = await import('./lifecycle.js');
const { parseAgentReport } = await import('../agent/report.js');
const { flushDocuments } = await import('../lib/store.js');

/** Un server con un po' di tutto: avviso aperto, manutenzione, storico, report dell'agent. */
function serverWithData(name) {
  const s = servers.createServer({ mode: 'agent', type: 'pve', site: 'Milano', name, enabled: true });
  alerts.trackIssues({ id: s.id, name }, [
    { severity: 'critical', category: 'disk', message: 'Disco guasto' },
  ]);
  maintenance.startMaintenance(s.id, 60);
  metrics._setSeries(s.id, 'st|*|local', {
    kind: 'space',
    label: 'Storage local',
    hourly: [[1, 1, 2]],
    daily: [],
  });
  reports.storeReport(s.id, parseAgentReport('===PP:meta===\nagent_version=4\nhostname=pve1\nproduct=pve\n'));
  flushDocuments();
  return s;
}

const traces = (id) => ({
  alerts: alerts.getActiveIssues().some((i) => i.serverId === id),
  maintenance: Boolean(maintenance.getMaintenance()[id]),
  metrics: fs.existsSync(path.join(dir, 'metrics', `${id}.json`)),
  reports: reports.getNodeReports(id).length > 0,
});
const NONE = { alerts: false, maintenance: false, metrics: false, reports: false };

test('eliminando un server spariscono anche avvisi, manutenzione, storico e report', () => {
  alerts._resetForTests({ clear: true });
  const s = serverWithData('Cluster');
  assert.deepEqual(traces(s.id), { alerts: true, maintenance: true, metrics: true, reports: true });
  assert.equal(lifecycle.removeServer(s.id), true);
  assert.equal(servers.getServer(s.id), null);
  assert.deepEqual(traces(s.id), NONE);
  assert.equal(lifecycle.removeServer(s.id), false);
});

test('dopo un ripristino: i server rimasti conservano storico e report, gli altri vengono ripuliti', () => {
  alerts._resetForTests({ clear: true });
  const kept = serverWithData('Cluster');
  const gone = serverWithData('Vecchio');
  lifecycle.afterServersReplaced([kept.id, gone.id], [kept.id]);
  assert.deepEqual(traces(gone.id), NONE);
  const k = traces(kept.id);
  assert.equal(k.metrics && k.reports && k.maintenance, true);
});

test('il ripristino funziona anche con servers.json danneggiato (è proprio il caso in cui serve)', async () => {
  const { resetDocuments, openDocuments } = await import('../lib/store.js');
  const exported = servers.exportServers();
  fs.writeFileSync(path.join(dir, 'servers.json'), '[{"id":');
  resetDocuments();
  assert.match(openDocuments().join(), /servers\.json: file danneggiato/);
  assert.equal(servers.replaceServers(exported), exported.length);
  resetDocuments();
  assert.deepEqual(openDocuments(), []);
  assert.equal(servers.listServers().length, exported.length);
});
