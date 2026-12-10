import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `pp-${name}-`));
process.env.DATA_DIR = tmp('old');
process.env.APP_SECRET = 'a'.repeat(64);

const { config } = await import('../config.js');
const servers = await import('./servers.js');
const { _resetKeyForTests } = await import('../security/crypto.js');
const backup = await import('./backup.js');
const notifySettings = await import('../notify/settings.js');
const offsite = await import('./offsite.js');
const appSettings = await import('./settings.js');

const PASS = 'Passphrase-Backup-Molto-Robusta-1';

/** Simula il passaggio a un server nuovo: altra cartella dati, altra chiave di cifratura. */
function moveToNewServer() {
  config.dataDir = tmp('new');
  config.appSecret = 'b'.repeat(64);
  _resetKeyForTests();
  servers._resetForTests();
  notifySettings._resetForTests();
  offsite._resetForTests();
  appSettings._resetForTests();
}

test('backup e ripristino su un altro server: gli agent restano collegati', async () => {
  const site = servers.createServer({ mode: 'agent', name: 'Sede Milano', type: 'pve', enabled: true });
  const token = servers.getAgentToken(site.id);
  const direct = servers.createServer({
    mode: 'api',
    name: 'PBS',
    type: 'pbs',
    host: '10.0.0.5',
    port: 8007,
    tokenId: 'monitor@pbs!proxpulse',
    tokenSecret: 'segreto-proxmox',
    enabled: true,
  });

  const tgToken = '123456:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
  notifySettings.saveSettings(
    notifySettings.validateSettings({ telegram: { enabled: true, token: tgToken, chatId: '42' } }).value,
  );
  const text = await backup.createBackup(PASS, {
    env: { DOMAIN: 'pp.example.it', POLL_INTERVAL: '60', APP_SECRET: 'non-va-nel-backup' },
  });
  assert.ok(!text.includes(token), 'il token non deve comparire in chiaro nel file');
  assert.ok(!text.includes('segreto-proxmox') && !text.includes(tgToken));

  moveToNewServer();
  assert.equal(servers.listServers().length, 0);

  const opened = await backup.openBackup(text, PASS);
  assert.deepEqual(opened.env, { DOMAIN: 'pp.example.it', POLL_INTERVAL: '60' });
  assert.equal(backup.applyBackup(opened), 2);
  assert.equal(notifySettings.getSettings().telegram.token, tgToken, 'notifiche ripristinate');

  assert.equal(servers.findServerByAgentToken(token)?.id, site.id);
  assert.equal(servers.getServerWithSecret(direct.id).tokenSecret, 'segreto-proxmox');
  const saved = fs.readFileSync(path.join(config.dataDir, 'servers.json'), 'utf8');
  assert.ok(!saved.includes(token) && !saved.includes('segreto-proxmox'), 'su disco i segreti sono cifrati');
});

test('passphrase errata, file alterato e passphrase debole vengono rifiutati', async () => {
  const text = await backup.createBackup(PASS);
  await assert.rejects(backup.openBackup(text, 'Passphrase-Sbagliata-Davvero-1'), /Passphrase errata/);

  const file = JSON.parse(text);
  const data = Buffer.from(file.data, 'base64');
  data[0] ^= 1;
  await assert.rejects(
    backup.openBackup(JSON.stringify({ ...file, data: data.toString('base64') }), PASS),
    /Passphrase errata oppure file/,
  );
  await assert.rejects(backup.openBackup('{"hello":1}', PASS), /non è un backup/);
  await assert.rejects(backup.createBackup('corta'), /troppo debole/);
});

test('un backup con dati non validi non cambia le sedi esistenti', () => {
  const before = servers.listServers();
  assert.throws(
    () => servers.replaceServers([{ id: 'x', name: 'A', mode: 'agent', type: 'pve' }]),
    /id non valido/,
  );
  assert.throws(
    () =>
      servers.replaceServers([
        {
          id: '11111111-1111-1111-1111-111111111111',
          name: 'A',
          mode: 'agent',
          type: 'pve',
          agentToken: 'x',
        },
      ]),
    /token agent non valido/,
  );
  assert.deepEqual(servers.listServers(), before);
});

test('backup automatici: nome, elenco e numero massimo di file', async () => {
  config.backup.passphrase = PASS;
  config.backup.keep = 2;
  for (const minute of [1, 2, 3]) await backup.runAutoBackup({ now: new Date(2026, 11, 10, 3, minute) });
  const files = backup.listBackupFiles();
  assert.equal(files.length, 2);
  assert.ok(files.every((f) => /^proxpulse-2026-12-10-030[23]\.ppbak$/.test(f.name)));
  assert.equal(backup.backupFilePath('../servers.json'), null);
  const content = fs.readFileSync(backup.backupFilePath(files[0].name), 'utf8');
  assert.equal((await backup.openBackup(content, PASS)).servers.length, 2);
});
