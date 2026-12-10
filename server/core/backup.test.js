import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { testServices } from '../testing/services.js';
import { openBackup } from './backup.js';
import { validateSettings } from '../notify/settings.js';
import { AGENT_SCRIPT } from '../agent/scripts.js';
import { SIGN_NAMESPACE } from './agent-updates.js';
import { demoSigner } from '../demo/signing.js';

const PASS = 'Passphrase-Backup-Molto-Robusta-1';

test('backup e ripristino su un altro server: gli agent restano collegati', async () => {
  const { servers, notifySettings, backups, agentUpdates } = testServices();
  const signer = demoSigner();
  agentUpdates.setKey(signer.key);
  agentUpdates.setSignature(signer.sign(fs.readFileSync(AGENT_SCRIPT), SIGN_NAMESPACE));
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
    validateSettings(
      { telegram: { enabled: true, token: tgToken, chatId: '42' } },
      notifySettings.getSettings(),
    ).value,
  );
  const text = await backups.createBackup(PASS, {
    env: { DOMAIN: 'pp.example.it', POLL_INTERVAL: '60', APP_SECRET: 'non-va-nel-backup' },
  });
  assert.ok(!text.includes(token), 'il token non deve comparire in chiaro nel file');
  assert.ok(!text.includes('segreto-proxmox') && !text.includes(tgToken));

  // server nuovo: altra cartella dati, altra chiave di cifratura
  const fresh = testServices();
  assert.equal(fresh.servers.listServers().length, 0);

  const opened = await openBackup(text, PASS);
  assert.deepEqual(opened.env, { DOMAIN: 'pp.example.it', POLL_INTERVAL: '60' });
  assert.equal(fresh.backups.applyBackup(opened), 2);
  assert.equal(fresh.notifySettings.getSettings().telegram.token, tgToken, 'notifiche ripristinate');
  // i nodi accettano solo la chiave ricevuta all'installazione: deve restare quella, con la sua firma
  assert.equal(fresh.agentUpdates.key(), agentUpdates.key());
  assert.equal(fresh.agentUpdates.signature(), agentUpdates.signature());
  assert.ok(fresh.agentUpdates.describe().signed);

  assert.equal(fresh.servers.findServerByAgentToken(token)?.id, site.id);
  assert.equal(fresh.servers.getServerWithSecret(direct.id).tokenSecret, 'segreto-proxmox');
  const saved = fs.readFileSync(path.join(fresh.config.dataDir, 'servers.json'), 'utf8');
  assert.ok(!saved.includes(token) && !saved.includes('segreto-proxmox'), 'su disco i segreti sono cifrati');
});

test('passphrase errata, file alterato e passphrase debole vengono rifiutati', async () => {
  const { backups } = testServices();
  const text = await backups.createBackup(PASS);
  await assert.rejects(openBackup(text, 'Passphrase-Sbagliata-Davvero-1'), /Passphrase errata/);

  const file = JSON.parse(text);
  const data = Buffer.from(file.data, 'base64');
  data[0] ^= 1;
  await assert.rejects(
    openBackup(JSON.stringify({ ...file, data: data.toString('base64') }), PASS),
    /Passphrase errata oppure file/,
  );
  await assert.rejects(openBackup('{"hello":1}', PASS), /non è un backup/);
  await assert.rejects(backups.createBackup('corta'), /troppo debole/);
});

test('un backup con dati non validi non cambia le sedi esistenti', () => {
  const { servers } = testServices();
  servers.createServer({ mode: 'agent', name: 'Sede Milano', type: 'pve', enabled: true });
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
  const { servers, backups } = testServices({ backup: { passphrase: PASS, keep: 2 } });
  servers.createServer({ mode: 'agent', name: 'Sede Milano', type: 'pve', enabled: true });
  servers.createServer({ mode: 'agent', name: 'Backup', type: 'pbs', enabled: true });
  for (const minute of [1, 2, 3]) await backups.runAutoBackup({ now: new Date(2026, 11, 10, 3, minute) });
  const files = backups.listBackupFiles();
  assert.equal(files.length, 2);
  assert.ok(files.every((f) => /^proxpulse-2026-12-10-030[23]\.ppbak$/.test(f.name)));
  assert.equal(backups.backupFilePath('../servers.json'), null);
  const content = fs.readFileSync(backups.backupFilePath(files[0].name), 'utf8');
  assert.equal((await openBackup(content, PASS)).servers.length, 2);
});
