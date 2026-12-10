import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { testServices } from '../testing/services.js';
import { parseAgentReport } from '../agent/report.js';

/** Un server con un po' di tutto: avviso aperto, manutenzione, storico, report dell'agent. */
function serverWithData(app, name) {
  const s = app.servers.createServer({ mode: 'agent', type: 'pve', site: 'Milano', name, enabled: true });
  app.alerts.trackIssues({ id: s.id, name }, [
    { severity: 'critical', category: 'disk', message: 'Disco guasto' },
  ]);
  app.maintenance.startMaintenance(s.id, 60);
  app.metrics.setSeries(s.id, 'st|*|local', {
    kind: 'space',
    label: 'Storage local',
    hourly: [[1, 1, 2]],
    daily: [],
  });
  app.reports.storeReport(
    s.id,
    parseAgentReport('===PP:meta===\nagent_version=4\nhostname=pve1\nproduct=pve\n'),
  );
  app.store.flush();
  return s;
}

const traces = (app, id) => ({
  alerts: app.alerts.getActiveIssues().some((i) => i.serverId === id),
  maintenance: Boolean(app.maintenance.getMaintenance()[id]),
  metrics: fs.existsSync(path.join(app.config.dataDir, 'metrics', `${id}.json`)),
  reports: app.reports.getNodeReports(id).length > 0,
});
const NONE = { alerts: false, maintenance: false, metrics: false, reports: false };

test('eliminando un server spariscono anche avvisi, manutenzione, storico e report', () => {
  const app = testServices();
  const s = serverWithData(app, 'Cluster');
  assert.deepEqual(traces(app, s.id), { alerts: true, maintenance: true, metrics: true, reports: true });
  assert.equal(app.lifecycle.removeServer(s.id), true);
  assert.equal(app.servers.getServer(s.id), null);
  assert.deepEqual(traces(app, s.id), NONE);
  assert.equal(app.lifecycle.removeServer(s.id), false);
});

test('dopo un ripristino: i server rimasti conservano storico e report, gli altri vengono ripuliti', () => {
  const app = testServices();
  const kept = serverWithData(app, 'Cluster');
  const gone = serverWithData(app, 'Vecchio');
  app.lifecycle.afterServersReplaced([kept.id, gone.id], [kept.id]);
  assert.deepEqual(traces(app, gone.id), NONE);
  const k = traces(app, kept.id);
  assert.equal(k.metrics && k.reports && k.maintenance, true);
});

test('il ripristino funziona anche con servers.json danneggiato (è proprio il caso in cui serve)', () => {
  const app = testServices();
  serverWithData(app, 'Cluster');
  const exported = app.servers.exportServers();
  fs.writeFileSync(path.join(app.config.dataDir, 'servers.json'), '[{"id":');
  // come al riavvio: nuovi servizi sulla stessa cartella
  const restarted = testServices({ dataDir: app.config.dataDir, appSecret: app.config.appSecret });
  assert.match(restarted.store.open().join(), /servers\.json: file danneggiato/);
  assert.equal(restarted.servers.replaceServers(exported), exported.length);
  const again = testServices({ dataDir: app.config.dataDir, appSecret: app.config.appSecret });
  assert.deepEqual(again.store.open(), []);
  assert.equal(again.servers.listServers().length, exported.length);
});
