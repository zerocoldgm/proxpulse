import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-ops-'));
process.env.APP_SECRET = 'd'.repeat(64);

const { config } = await import('../config.js');
const alerts = await import('./alerts.js');
const maintenance = await import('./maintenance.js');
const servers = await import('./servers.js');
const backup = await import('./backup.js');
const offsite = await import('./offsite.js');
const system = await import('./system-issues.js');
const notifySettings = await import('../notify/settings.js');
const heartbeat = await import('../notify/heartbeat.js');
const { selectEvents } = await import('../notify/index.js');
const { buildMessage } = await import('../notify/message.js');
const { fakeHttp, fakeSmtp, fakeWebdav } = await import('../testing/fakes.js');

const SITE = { id: 's1', name: 'Sede Milano' };
const DISK = { severity: 'critical', category: 'disk', message: 'Disco guasto: /dev/sdb', node: 'pve1' };
const OFFLINE = { severity: 'offline', category: 'server', id: 'offline', message: 'Sede offline' };
const RULES = { warnings: true, resolved: true };
const PASS = 'Passphrase-Backup-Molto-Robusta-1';
const later = (h) => new Date(Date.now() + h * 3600 * 1000);

/* ---------------- Manutenzione e presa in carico ---------------- */

test('manutenzione: niente notifiche, alla fine solo i problemi ancora presenti', () => {
  alerts._resetForTests({ clear: true });
  maintenance.startMaintenance(SITE.id, 60);
  assert.ok(maintenance.inMaintenance(SITE.id));
  assert.ok(!maintenance.inMaintenance(SITE.id, later(2).getTime()), 'scade da sola');

  // riavvio della sede durante la manutenzione: offline e poi di nuovo online, nessun avviso
  const off = alerts.trackIssues(SITE, [OFFLINE], { muted: true });
  assert.equal(off.length, 1);
  assert.deepEqual(selectEvents(off, RULES), []);
  const back = alerts.trackIssues(SITE, [DISK], { muted: true });
  assert.deepEqual(
    back.map((e) => `${e.kind} ${e.muted}`),
    ['open true', 'resolved true'],
  );
  assert.deepEqual(selectEvents(back, RULES), []);
  assert.deepEqual(alerts.dueReminders(1, later(2), maintenance.inMaintenance), [], 'niente promemoria');
  assert.deepEqual(alerts.releaseMaintenance(maintenance.inMaintenance), [], 'manutenzione ancora attiva');

  // a fine manutenzione il disco è ancora guasto: viene notificato una volta
  maintenance.endMaintenance(SITE.id);
  const released = alerts.releaseMaintenance(maintenance.inMaintenance);
  assert.equal(released.length, 1);
  assert.equal(released[0].kind, 'open');
  assert.equal(selectEvents(released, RULES).length, 1);
  assert.match(buildMessage(released).text, /Ancora presente alla fine della manutenzione/);
  assert.deepEqual(alerts.releaseMaintenance(maintenance.inMaintenance), []);
  assert.throws(() => maintenance.startMaintenance(SITE.id, 0), /Durata non valida/);
});

test('manutenzione: un problema risolto prima della fine non viene mai notificato', () => {
  alerts._resetForTests({ clear: true });
  maintenance.startMaintenance(SITE.id, 30);
  alerts.trackIssues(SITE, [DISK], { muted: true });
  maintenance.endMaintenance(SITE.id);
  // disco sostituito: alla prima verifica dopo la manutenzione il problema è sparito
  const ev = alerts.trackIssues(SITE, []);
  assert.deepEqual(
    ev.map((e) => `${e.kind} ${e.muted}`),
    ['resolved true'],
  );
  assert.deepEqual(selectEvents(ev, RULES), []);
});

test('presa in carico: il problema resta aperto ma senza promemoria', () => {
  alerts._resetForTests({ clear: true });
  const [open] = alerts.trackIssues(SITE, [DISK]);
  assert.ok(alerts.acknowledge(open.key));
  assert.ok(alerts.getActiveIssues()[0].ackedAt);
  assert.deepEqual(alerts.dueReminders(24, later(25)), []);
  alerts.acknowledge(open.key, false);
  assert.equal(alerts.dueReminders(24, later(25)).length, 1);
  assert.equal(alerts.acknowledge('inesistente'), false);
  // quando si risolve arriva comunque la notifica
  assert.equal(selectEvents(alerts.trackIssues(SITE, []), RULES).length, 1);
});

test("riepilogo sedi: problemi con stato dell'avviso, anche quelli non verificabili da offline", () => {
  alerts._resetForTests({ clear: true });
  const [open] = alerts.trackIssues(SITE, [DISK]);
  alerts.acknowledge(open.key);
  const [disk] = alerts.withAlertState(SITE.id, [DISK]);
  assert.equal(disk.key, open.key);
  assert.ok(disk.firstSeen && disk.ackedAt);
  assert.equal(disk.unverified, undefined);
  // sede offline: il disco guasto resta nell'elenco come ultimo stato noto
  alerts.trackIssues(SITE, [OFFLINE], { unseen: (e) => e.id !== 'offline' });
  const list = alerts.withAlertState(SITE.id, [OFFLINE]);
  assert.deepEqual(
    list.map((i) => [i.message, Boolean(i.unverified)]),
    [
      ['Sede offline', false],
      ['Disco guasto: /dev/sdb', true],
    ],
  );
  assert.deepEqual(alerts.withAlertState('altra-sede', []), []);
});

/* ---------------- Controllo esterno ---------------- */

test('controllo esterno: una chiamata al minuto, errori registrati', async (t) => {
  let status = 200;
  const hc = await fakeHttp(() => [status, {}]);
  t.after(() => hc.close());
  heartbeat._resetHeartbeatForTests();
  const s = notifySettings.getSettings();
  notifySettings.saveSettings({ ...s, heartbeat: { enabled: true, url: `${hc.url}/ping/abc` } });

  const now = Date.now();
  await heartbeat.beat(now);
  await heartbeat.beat(now + 5000);
  assert.equal(hc.requests.length, 1, 'al massimo una chiamata al minuto');
  assert.equal(hc.requests[0].url, '/ping/abc');
  assert.ok(heartbeat.heartbeatStatus().lastOkAt);

  status = 500;
  await heartbeat.beat(now + 61000);
  assert.equal(hc.requests.length, 2);
  assert.match(heartbeat.heartbeatStatus().lastError, /HTTP 500/);
  await assert.rejects(heartbeat.testBeat('http://127.0.0.1:1/x'), /non raggiungibile/);

  notifySettings.saveSettings({ ...s, heartbeat: { enabled: false, url: '' } });
  await heartbeat.beat(now + 200000);
  assert.equal(hc.requests.length, 2, 'disattivato: nessuna chiamata');
  assert.equal(
    notifySettings.validateSettings({ heartbeat: { enabled: true, url: 'non-un-url' } }).errors.length,
    1,
  );
});

/* ---------------- Copia esterna dei backup ---------------- */

const davConfig = (dav, extra = {}) => ({
  webdav: { enabled: true, url: dav.url, user: 'u1', password: 'dav-pass', keep: 2, ...extra },
  email: { enabled: false, everyDays: 7 },
});

test('copia esterna WebDAV: caricamento, ultime N copie, prova del collegamento', async (t) => {
  const dav = await fakeWebdav();
  t.after(() => dav.close());
  config.backup.passphrase = PASS;
  servers.createServer({ mode: 'agent', name: 'Sede Milano', type: 'pve', enabled: true });
  offsite.saveOffsite(davConfig(dav));
  assert.ok(!fs.readFileSync(path.join(config.dataDir, 'offsite.json'), 'utf8').includes('dav-pass'));
  assert.equal(offsite.getPublicOffsite().webdav.password, undefined);
  assert.equal(offsite.getPublicOffsite().webdav.hasSecret, true);

  await offsite.testWebdav(offsite.getOffsite().webdav); // crea anche la cartella mancante
  assert.equal(dav.files.size, 0, 'il file di prova viene cancellato');

  dav.files.set('altro-file.txt', 'non toccare');
  const names = [];
  for (const minute of [1, 2, 3]) {
    const r = await backup.runAutoBackup({ now: new Date(2026, 11, 10, 3, minute) });
    assert.deepEqual(r.offsite, { webdav: { ok: true } });
    names.push(r.name);
  }
  assert.deepEqual([...dav.files.keys()].sort(), ['altro-file.txt', names[1], names[2]].sort());
  assert.equal(dav.files.get(names[2]), fs.readFileSync(backup.backupFilePath(names[2]), 'utf8'));
  assert.ok(offsite.getPublicOffsite().state.webdav.lastOkAt);
});

test('copia esterna non riuscita: avviso in ProxPulse, che si chiude quando torna a funzionare', async (t) => {
  const dav = await fakeWebdav();
  t.after(() => dav.close());
  alerts._resetForTests({ clear: true });
  offsite.saveOffsite(davConfig(dav, { password: 'sbagliata' }));
  const r = await backup.runAutoBackup({ now: new Date(2026, 11, 11, 3, 0) });
  assert.equal(r.offsite.webdav.ok, false);
  assert.match(r.offsite.webdav.error, /utente o password errati/);
  const [issue] = system.getSystemIssues();
  assert.match(issue.message, /Copia esterna del backup \(WebDAV\) non riuscita/);
  const opened = system.trackSystemIssues();
  assert.deepEqual(
    opened.map((e) => `${e.kind} ${e.server}`),
    ['open ProxPulse'],
  );

  offsite.saveOffsite(davConfig(dav));
  await backup.runAutoBackup({ now: new Date(2026, 11, 11, 4, 0) });
  assert.deepEqual(system.getSystemIssues(), []);
  assert.deepEqual(
    system.trackSystemIssues().map((e) => e.kind),
    ['resolved'],
  );
});

test('copia esterna via email: backup in allegato con la frequenza scelta', async (t) => {
  const smtp = await fakeSmtp();
  t.after(() => smtp.close());
  const s = notifySettings.getSettings();
  notifySettings.saveSettings({
    ...s,
    email: {
      enabled: false, // il canale per gli avvisi può essere spento: serve solo la configurazione
      host: '127.0.0.1',
      port: smtp.port,
      security: 'none',
      user: 'alert@example.it',
      password: 'smtp-pass',
      from: 'pp@example.it',
      to: 'admin@example.it',
    },
  });
  const { errors, value } = offsite.validateOffsite({
    webdav: { enabled: false },
    email: { enabled: true, everyDays: 7 },
  });
  assert.deepEqual(errors, []);
  offsite.saveOffsite(value);

  const first = await backup.runAutoBackup({ now: new Date(2026, 11, 12, 3, 0) });
  assert.deepEqual(first.offsite, { email: { ok: true } });
  assert.equal(smtp.mails.length, 1);
  assert.ok(smtp.mails[0].raw.includes(first.name), 'il backup è allegato');
  assert.match(smtp.mails[0].raw, /BACKUP_PASSPHRASE/);

  const next = await backup.runAutoBackup({ now: new Date(2026, 11, 13, 3, 0) });
  assert.deepEqual(next.offsite, {}, 'settimanale: il giorno dopo non parte');
  await backup.runAutoBackup({ now: new Date(2026, 11, 13, 3, 5), force: true });
  assert.equal(smtp.mails.length, 2, '"Esegui ora" la manda comunque');
});

test('copia esterna: validazione e impostazioni incluse nel backup', async () => {
  const bad = offsite.validateOffsite(
    {
      webdav: { enabled: true, url: 'http://storage.example.it', user: '', password: '' },
      email: { enabled: true },
    },
    undefined,
    { emailConfigured: false },
  );
  assert.equal(bad.errors.length, 3);
  const ok = offsite.validateOffsite({
    webdav: { enabled: true, url: 'https://u123.your-storagebox.de/proxpulse', user: 'u123', password: 'p' },
  });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.value.webdav.url, 'https://u123.your-storagebox.de/proxpulse/');
  offsite.saveOffsite(ok.value);

  const restored = await backup.openBackup(await backup.createBackup(PASS), PASS);
  assert.equal(restored.offsite.webdav.password, 'p');
  assert.equal(restored.offsite.email.enabled, true);
});
