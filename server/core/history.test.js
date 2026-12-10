import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-history-'));
process.env.APP_SECRET = 'e'.repeat(64);

const { config } = await import('../config.js');
const { evaluate } = await import('./health.js');
const alerts = await import('./alerts.js');
const metrics = await import('./metrics.js');
const { collectPveBackups, collectPbsBackups } = await import('../collectors/backups.js');
const { parseAgentReport } = await import('../agent/report.js');
const { createReportApi } = await import('../agent/transport.js');

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const NOW_S = Math.floor(Date.now() / 1000);
const ID = '11111111-2222-4333-8444-555555555555';

/* ---------------- Backup delle VM/CT ---------------- */

const RESOURCES = [
  { type: 'qemu', vmid: 101, name: 'web', node: 'pve1', status: 'running' },
  { type: 'qemu', vmid: 102, name: 'db', node: 'pve1', status: 'running' },
  { type: 'lxc', vmid: 201, name: 'dns', node: 'pve2', status: 'running' },
  { type: 'qemu', vmid: 103, name: 'test', node: 'pve2', status: 'stopped' },
  { type: 'qemu', vmid: 104, name: 'nuova', node: 'pve2', status: 'running' },
  { type: 'qemu', vmid: 9000, name: 'template', node: 'pve1', template: 1 },
  { type: 'storage', storage: 'local' },
];
const STORAGES = [
  { node: 'pve1', name: 'pbs', active: true, shared: true, content: 'backup' },
  { node: 'pve2', name: 'pbs', active: true, shared: true, content: 'backup' },
  { node: 'pve2', name: 'local', active: true, shared: false, content: 'iso,vztmpl,backup' },
  { node: 'pve1', name: 'local-zfs', active: true, shared: false, content: 'images,rootdir' },
];

/** Report di due nodi come li invia l'agent (pve2 ha anche il backup locale della CT 201). */
function agentApi() {
  const report = (node, sections) =>
    parseAgentReport(
      `===PP:meta===\nagent_version=4\nhostname=${node}\nproduct=pve\n` +
        Object.entries(sections)
          .map(([p, d]) => `===PP:api ${p}===\n${JSON.stringify(d)}\n`)
          .join(''),
    );
  const notCovered = [{ vmid: 103, name: 'test', type: 'qemu' }];
  return createReportApi([
    {
      ...report('pve1', {
        '/cluster/backup-info/not-backed-up': notCovered,
        '/nodes/pve1/storage/pbs/content': [
          { vmid: 101, ctime: NOW_S - 6 * 3600 },
          { vmid: 102, ctime: NOW_S - 3 * 86400 },
        ],
      }),
      receivedAt: new Date().toISOString(),
    },
    {
      ...report('pve2', {
        '/cluster/backup-info/not-backed-up': notCovered,
        '/nodes/pve2/storage/local/content': [{ vmid: 201, ctime: NOW_S - 9 * 86400 }],
      }),
      receivedAt: new Date().toISOString(),
    },
  ]);
}

const base = (extra) => ({
  reachable: true,
  nodes: [],
  disks: [],
  pools: [],
  storages: [],
  failedTasks: [],
  ...extra,
});

test('backup: elenco per VM/CT dai report degli agent (storage condivisi letti una volta)', async () => {
  const b = await collectPveBackups(agentApi(), { resources: RESOURCES, storages: STORAGES });
  assert.deepEqual(b.storages, ['pbs', 'local']);
  assert.equal(b.complete, true);
  assert.deepEqual(
    b.guests.map((g) => `${g.type} ${g.vmid} ${g.inJob} ${g.last ? 'sì' : 'no'}`),
    ['VM 101 true sì', 'VM 102 true sì', 'VM 103 false no', 'VM 104 true no', 'CT 201 true sì'],
    'niente template né risorse che non sono VM/CT',
  );
});

test('backup: avvisi per VM senza job, senza backup o con backup vecchi; le ignorate no', async () => {
  const backups = await collectPveBackups(agentApi(), { resources: RESOURCES, storages: STORAGES });
  const { issues, status } = evaluate(base({ backups }));
  const msgs = issues.filter((i) => i.category === 'backup').map((i) => `${i.severity}: ${i.message}`);
  assert.deepEqual(msgs, [
    'warning: VM 102 (db): ultimo backup 3 giorni fa (' + msgs[0].split('(')[2],
    'warning: VM 103 (test) non è in nessun job di backup',
    'warning: VM 104 (nuova): nessun backup trovato',
    'critical: CT 201 (dns): ultimo backup 9 giorni fa (' + msgs[3].split('(')[2],
  ]);
  assert.equal(status, 'critical');

  const ignored = evaluate(base({ backups, backupIgnore: ['103', '201'] })).issues;
  assert.ok(!ignored.some((i) => /VM 103|CT 201/.test(i.message)));

  // un elenco non leggibile: niente avvisi di "età", solo un'informazione
  const partial = evaluate(base({ backups: { ...backups, complete: false, errors: ['pbs'] } })).issues;
  assert.deepEqual(
    partial.filter((i) => i.category === 'backup').map((i) => i.severity),
    ['warning', 'info'],
    'resta solo "nessun job" (dato certo) più l\'informazione',
  );
});

test('backup PBS: avviso se un datastore non riceve nuovi backup', async () => {
  const api = {
    async get(p) {
      if (p === '/admin/datastore/main/groups')
        return [
          { 'backup-type': 'vm', 'backup-id': '101', 'last-backup': NOW_S - 3 * 86400, 'backup-count': 14 },
          { 'backup-type': 'vm', 'backup-id': '999', 'last-backup': NOW_S - 90 * 86400, 'backup-count': 3 },
        ];
      if (p === '/admin/datastore/offsite/groups')
        return [{ 'backup-type': 'ct', 'backup-id': '201', 'last-backup': NOW_S - 3600 }];
      throw new Error('no');
    },
  };
  const backups = await collectPbsBackups(api, ['main', 'offsite']);
  assert.equal(backups.groups.length, 3);
  const msgs = evaluate(base({ backups }))
    .issues.filter((i) => i.category === 'backup')
    .map((i) => i.message);
  assert.deepEqual(msgs, ['Datastore main: nessun nuovo backup da 3 giorni']);
});

test('avvisi: un problema che peggiora viene notificato di nuovo, senza falso "risolto"', () => {
  alerts._resetForTests({ clear: true });
  const site = { id: 's1', name: 'Sede' };
  const issue = (severity) => ({ severity, category: 'backup', id: 'bk-old|102', message: 'VM 102 vecchio' });
  assert.equal(alerts.trackIssues(site, [issue('warning')]).length, 1);
  const ev = alerts.trackIssues(site, [issue('critical')]);
  assert.deepEqual(
    ev.map((e) => `${e.kind} ${e.severity} ${e.escalated}`),
    ['open critical true'],
  );
  assert.deepEqual(alerts.trackIssues(site, [issue('warning')]), [], 'migliorare non notifica');
});

/* ---------------- Storico e previsioni ---------------- */

/** Snapshot con uno storage che cresce di 50 GB al giorno e un SSD che si consuma. */
const GB = 1024 ** 3;
const snapAt = (day) => ({
  reachable: true,
  nodes: [{ name: 'pve1' }],
  storages: [{ node: 'pve1', name: 'data', total: 5000 * GB, used: (1000 + 50 * day) * GB, shared: false }],
  pools: [{ node: 'pve1', name: 'tank', size: 4000 * GB, alloc: 1000 * GB }],
  disks: [{ node: 'pve1', devpath: '/dev/nvme0n1', serial: 'S1', model: 'SSD', wearout: 100 - day * 0.1 }],
});

test("storico: un punto all'ora, poi un punto al giorno; previsione di riempimento", () => {
  metrics._resetForTests();
  const start = Date.now() - 60 * DAY;
  for (let h = 0; h <= 60 * 24; h++) metrics.record(ID, snapAt(h / 24), start + h * HOUR);
  const now = start + 60 * 24 * HOUR;

  const all = metrics.getMetrics(ID, '14d', now);
  const [space, pool, wear] = ['st|', 'zp|', 'wr|'].map((k) => all.find((x) => x.key.startsWith(k)));
  assert.equal(space.label, 'Storage data');
  assert.ok(
    space.points.length >= 14 * 24 && space.points.length <= 14 * 24 + 1,
    'orari degli ultimi 14 giorni',
  );
  assert.equal(pool.points.at(-1)[1], 25, 'percentuale di occupazione');
  assert.equal(wear.kind, 'wear');

  const year = metrics.getMetrics(ID, '1y', now).find((x) => x.key === space.key);
  assert.ok(year.points.length >= 60 && year.points.length <= 62, 'un punto al giorno');

  // oggi 4000 GB su 5000, +50 GB al giorno: pieno tra 20 giorni
  const f = space.forecast;
  assert.ok(Math.abs(f.perDay / GB - 50) < 0.5, `crescita ${f.perDay / GB}`);
  assert.equal(f.daysToFull, 20);
  assert.equal(pool.forecast.daysToFull, null, 'pool stabile: nessuna previsione di pieno');
  assert.ok(wear.forecast.perMonth < -2.9 && wear.forecast.perMonth > -3.1, 'usura 3% al mese');
});

test('previsioni: avviso se lo storage si riempirà entro 14 giorni e non è già in "attenzione"', () => {
  metrics.forgetMetrics(ID);
  const start = Date.now() - 4 * DAY;
  // 1400 GB su 2000, +50 GB al giorno: pieno tra 12 giorni (70% oggi)
  const at = (d) => ({
    ...snapAt(0),
    storages: [{ node: 'pve1', name: 'data', total: 2000 * GB, used: (1200 + 50 * d) * GB, shared: false }],
  });
  for (let h = 0; h <= 4 * 24; h++) metrics.record(ID, at(h / 24), start + h * HOUR);
  const now = start + 4 * 24 * HOUR;
  const [fc] = metrics.spaceForecasts(ID, now);
  assert.equal(fc.daysToFull, 12);
  assert.equal(fc.alert, true);

  const { issues } = evaluate(base({ forecasts: [fc] }));
  assert.deepEqual(
    issues.map((i) => `${i.severity} ${i.id}: ${i.message}`),
    [`warning forecast|${fc.key}: Storage data si riempirà in circa 12 giorni (al ritmo attuale)`],
  );
  config.thresholds.forecastDays = 7;
  assert.equal(metrics.spaceForecasts(ID, now)[0].alert, false);
  config.thresholds.forecastDays = 14;
});

test('storico: salvato su disco e cancellato con la sede', () => {
  metrics.flushMetrics();
  const file = path.join(config.dataDir, 'metrics', `${ID}.json`);
  assert.ok(fs.existsSync(file));
  metrics._resetForTests();
  assert.ok(metrics.getMetrics(ID).length > 0, 'ricaricato dal file');
  metrics.forgetMetrics(ID);
  assert.ok(!fs.existsSync(file));
  metrics.record('../../etc', snapAt(0));
  assert.deepEqual(metrics.getMetrics('../../etc'), [], 'id non valido: ignorato');
});
