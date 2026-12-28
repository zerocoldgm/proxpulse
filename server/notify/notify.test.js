import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { testServices } from '../testing/services.js';
import { createChannels } from './channels.js';
import { buildMessage } from './message.js';
import { isInQuietHours, selectEvents } from './index.js';
import { fakeHttp, fakeSmtp } from '../testing/fakes.js';

const SITE = { id: 's1', name: 'Sede Milano' };
const DISK = {
  severity: 'critical',
  category: 'disk',
  message: 'Disco guasto (SMART FAILED): /dev/sdb',
  node: 'pve1',
};
const OFFLINE = { severity: 'offline', category: 'server', id: 'offline', message: 'Sede offline' };
const FULL = { severity: 'warning', category: 'storage', message: "Storage local pieno all'87%" };
const TG_TOKEN = '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** Email (server finto), Telegram (server finto) e webhook configurati; `rules` e canali modificabili. */
function withChannels({
  smtpPort = 25,
  telegramApi,
  webhook,
  email = {},
  rules = {},
  retryDelays = [],
} = {}) {
  const app = testServices({ channels: createChannels({ telegramApi }), retryDelays });
  const { errors, value } = app.notifySettings.validate({
    email: {
      enabled: true,
      host: '127.0.0.1',
      port: smtpPort,
      from: 'pp@example.it',
      to: 'a@example.it, b@example.it',
      user: 'alert@example.it',
      password: 'smtp-pass',
      security: 'none',
      ...email,
    },
    telegram: { enabled: true, token: TG_TOKEN, chatId: '42' },
    webhook: webhook || { enabled: false, url: '' },
    rules: { warnings: true, resolved: true, reminderHours: 24, ...rules },
  });
  assert.deepEqual(errors, []);
  app.notifySettings.saveSettings(value);
  return app;
}

test('avvisi: nuovo problema, nessun doppione, risolto', () => {
  const { alerts } = testServices();
  const open = alerts.trackIssues(SITE, [DISK, FULL]);
  assert.deepEqual(
    open.map((e) => e.kind),
    ['open', 'open'],
  );
  assert.equal(
    alerts.trackIssues(SITE, [DISK, { ...FULL, message: "Storage local pieno all'88%" }]).length,
    0,
  );

  const resolved = alerts.trackIssues(SITE, [DISK]);
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].kind, 'resolved');
  assert.equal(resolved[0].category, 'storage');
  assert.equal(alerts.getActiveIssues().length, 1);
});

test('avvisi: dopo un riavvio nessun falso allarme e i problemi già noti non si ripetono', async () => {
  const before = testServices();
  before.alerts.trackIssues(SITE, [DISK]);
  await new Promise((r) => setTimeout(r, 1200)); // salvataggio differito, senza flush esplicito
  const { dataDir, appSecret } = before.config;

  // riavvio: subito dopo, la sede sembra offline (gli agent non hanno ancora inviato): ignorato
  const restarted = testServices({ dataDir, appSecret, startedAt: Date.now() });
  assert.deepEqual(restarted.alerts.trackIssues(SITE, [OFFLINE]), []);
  assert.equal(restarted.alerts.getActiveIssues().length, 1, 'il disco guasto è stato ricaricato da disco');
  // finito il periodo di attesa: il disco guasto era già stato notificato
  const later = testServices({ dataDir, appSecret });
  assert.deepEqual(later.alerts.trackIssues(SITE, [DISK]), []);
});

test('avvisi: con la sede offline i problemi dei dischi restano aperti', () => {
  const { alerts } = testServices();
  alerts.trackIssues(SITE, [DISK]);
  const offline = alerts.trackIssues(SITE, [OFFLINE], { unseen: (e) => e.id !== 'offline' });
  assert.deepEqual(
    offline.map((e) => e.kind),
    ['open'],
    'solo "offline", nessun falso "risolto"',
  );
  const back = alerts.trackIssues(SITE, [DISK]);
  assert.deepEqual(
    back.map((e) => `${e.kind} ${e.id}`),
    ['resolved offline'],
    'al ritorno si risolve solo "offline", il disco non viene ri-notificato',
  );
});

test('avvisi: promemoria per i problemi critici ancora aperti', () => {
  const { alerts } = testServices();
  alerts.trackIssues(SITE, [DISK, FULL]);
  const later = new Date(Date.now() + 25 * 3600 * 1000);
  const due = alerts.dueReminders(24, later);
  assert.equal(due.length, 1);
  assert.equal(due[0].kind, 'reminder');
  assert.equal(alerts.dueReminders(24, later).length, 0, 'non si ripete subito');
  assert.equal(alerts.dueReminders(0, later).length, 0, '0 = promemoria disattivati');
});

test('messaggio: oggetto chiaro e eventi dal più grave', () => {
  const now = new Date().toISOString();
  const msg = buildMessage([
    { ...FULL, kind: 'open', server: 'Sede Roma', at: now },
    { ...OFFLINE, kind: 'open', server: 'Sede Napoli', at: now },
    { ...DISK, kind: 'resolved', server: 'Sede Milano', at: now, firstSeen: now },
  ]);
  assert.match(msg.subject, /^⚫ ProxPulse: 1 problema critico · 3 server$/);
  assert.ok(msg.text.indexOf('OFFLINE') < msg.text.indexOf('ATTENZIONE'));
  assert.ok(msg.text.indexOf('ATTENZIONE') < msg.text.indexOf('RISOLTO'));
  const single = buildMessage([{ ...DISK, kind: 'open', server: 'Sede Milano', at: now }]);
  assert.equal(single.subject, '🔴 ProxPulse: Disco guasto (SMART FAILED): /dev/sdb · Sede Milano');
});

test('impostazioni: segreti cifrati su disco e mai restituiti, validazione', () => {
  const { config, notifySettings: settings } = testServices();
  const { errors, value } = settings.validate({
    email: {
      enabled: true,
      host: '127.0.0.1',
      port: 25,
      from: 'pp@example.it',
      to: 'a@example.it, b@example.it',
      user: 'alert@example.it',
      password: 'smtp-pass',
      security: 'none',
    },
    telegram: { enabled: true, token: TG_TOKEN, chatId: '42' },
    webhook: { enabled: false, url: '' },
    rules: { warnings: true, resolved: true, reminderHours: 24 },
  });
  assert.deepEqual(errors, []);
  settings.saveSettings(value);
  const disk = fs.readFileSync(path.join(config.dataDir, 'notifications.json'), 'utf8');
  assert.ok(!disk.includes('smtp-pass') && !disk.includes('AAAAAAAAAA'));
  const pub = settings.getPublicSettings();
  assert.equal(pub.email.hasSecret, true);
  assert.equal(pub.email.password, undefined);
  assert.equal(pub.telegram.token, undefined);

  // salvando senza segreti restano quelli di prima
  const again = settings.validate({ ...pub, email: { ...pub.email, password: '' } });
  assert.equal(again.value.email.password, 'smtp-pass');

  const bad = settings.validate({
    email: { enabled: true, host: 'smtp example', from: 'x', to: '' },
    telegram: { enabled: true, token: 'nope', chatId: 'abc' },
    webhook: { enabled: true, url: 'ftp://x' },
    rules: { reminderHours: -1 },
  });
  assert.equal(bad.errors.length, 7);
});

test('invio su email, Telegram e webhook, rispettando le regole', async (t) => {
  const smtp = await fakeSmtp();
  const tg = await fakeHttp(() => [200, { ok: true }]);
  const hook = await fakeHttp(() => [204, {}]);
  t.after(() => [smtp, tg, hook].forEach((s) => s.close()));
  const { notifier, notifySettings: settings } = withChannels({
    smtpPort: smtp.port,
    telegramApi: tg.url,
    webhook: { enabled: true, url: `${hook.url}/hook` },
    rules: { warnings: false },
  });
  const { notify, sendTest, getDeliveries } = notifier;
  const now = new Date().toISOString();
  await notify([
    { ...DISK, kind: 'open', server: 'Sede Milano', at: now },
    { ...FULL, kind: 'open', server: 'Sede Milano', at: now },
  ]);

  assert.equal(smtp.mails.length, 1);
  assert.deepEqual(smtp.mails[0].to, ['a@example.it', 'b@example.it']);
  assert.match(smtp.mails[0].raw, /Disco guasto/);
  assert.ok(!/pieno/.test(smtp.mails[0].raw), 'gli avvisi "attenzione" sono disattivati');
  assert.equal(tg.requests[0].url, '/bot123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/sendMessage');
  assert.equal(tg.requests[0].body.chat_id, '42');
  assert.match(tg.requests[0].body.text, /CRITICO · Sede Milano/);
  assert.equal(hook.requests[0].body.events.length, 1);
  assert.ok(getDeliveries().filter((d) => d.ok).length >= 3);

  await notify([{ ...FULL, kind: 'open', server: 'Sede Milano', at: now }]);
  assert.equal(smtp.mails.length, 1, 'solo avvisi "attenzione": nessun invio');
  const cfg = settings.getSettings().email;
  await assert.rejects(sendTest('email', { ...cfg, password: 'sbagliata' }), /rifiutato utente o password/);
  await sendTest('email', cfg);
  assert.match(smtp.mails.at(-1).raw, /le notifiche via Email funzionano/);
});

test('errori di invio leggibili e registrati, nuovi tentativi', async (t) => {
  const tg = await fakeHttp(() => [400, { ok: false, description: 'Bad Request: chat not found' }]);
  t.after(() => tg.close());
  const { notifier, notifySettings: settings } = withChannels({ telegramApi: tg.url, retryDelays: [10] });
  const { notify, sendTest, getDeliveries } = notifier;
  const s = settings.getSettings();
  await assert.rejects(sendTest('telegram', s.telegram), /chat non trovata/);
  await assert.rejects(
    sendTest('email', { ...s.email, port: 1, host: '127.0.0.1' }),
    /Server di posta non raggiungibile/,
  );

  settings.saveSettings({
    ...s,
    email: { ...s.email, enabled: false },
    webhook: { enabled: false, url: '' },
  });
  await notify([{ ...DISK, kind: 'open', server: 'Sede Milano', at: new Date().toISOString() }]);
  await new Promise((r) => setTimeout(r, 100));
  const failed = getDeliveries().filter((d) => d.channel === 'telegram' && !d.test);
  assert.equal(failed.length, 2, 'primo tentativo + un nuovo tentativo');
  assert.ok(failed.every((d) => !d.ok && /chat non trovata/.test(d.error)));
});

test('Telegram: trova il chat ID dalle chat che hanno scritto al bot', async (t) => {
  const tg = await fakeHttp(() => [
    200,
    {
      ok: true,
      result: [{ message: { chat: { id: 987, type: 'private', first_name: 'Mario', last_name: 'Rossi' } } }],
    },
  ]);
  t.after(() => tg.close());
  const channels = createChannels({ telegramApi: tg.url });
  assert.deepEqual(await channels.telegramChats(TG_TOKEN), [
    { id: '987', name: 'Mario Rossi', type: 'private' },
  ]);
});

test('fascia silenziosa notturna: silenzia i warning di notte ma fa passare i critici se consentito', () => {
  const rules = {
    warnings: true,
    resolved: true,
    quietHours: { enabled: true, from: '23:00', to: '07:00', allowCritical: true },
  };
  const at0200 = new Date(2026, 0, 1, 2, 15);
  const at1400 = new Date(2026, 0, 1, 14, 0);
  assert.equal(isInQuietHours(rules.quietHours, at0200), true);
  assert.equal(isInQuietHours(rules.quietHours, at1400), false);

  const events = [
    { ...DISK, kind: 'open' },
    { ...FULL, kind: 'open' },
    { ...DISK, kind: 'resolved' },
  ];
  // Alle 02:15 passa solo il problema critico aperto (warning e risolto restano silenziosi)
  assert.deepEqual(
    selectEvents(events, rules, at0200).map((e) => e.category),
    ['disk'],
  );
  // Alle 14:00 passano tutti e 3
  assert.equal(selectEvents(events, rules, at1400).length, 3);
  // Se allowCritical=false, di notte non passa nulla
  assert.equal(
    selectEvents(events, { ...rules, quietHours: { ...rules.quietHours, allowCritical: false } }, at0200)
      .length,
    0,
  );
});
