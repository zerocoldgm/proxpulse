import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { collectPve } from './pve.js';
import { collectPbs } from './pbs.js';
import { PVE_API as PVE, PBS_API as PBS } from '../fixtures/proxmox-api.js';

// Server HTTPS finto che imita le API Proxmox con un certificato self-signed
let server;
let port;
let fingerprint;
const seenAuth = [];

before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-test-'));
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-keyout',
      path.join(dir, 'k.pem'),
      '-out',
      path.join(dir, 'c.pem'),
    ],
    { stdio: 'ignore' },
  );
  const cert = fs.readFileSync(path.join(dir, 'c.pem'));
  fingerprint = new crypto.X509Certificate(cert).fingerprint256;
  server = https.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert }, (req, res) => {
    seenAuth.push(req.headers.authorization);
    const url = new URL(req.url, 'https://x');
    const p = url.pathname.replace('/api2/json', '');
    const isPbs = String(req.headers.authorization).startsWith('PBSAPIToken=');
    if (!/^(PVE|PBS)APIToken=monitor@(pve|pbs)!t[=:]secret$/.test(req.headers.authorization || '')) {
      res.writeHead(401).end();
      return;
    }
    const data = (isPbs ? PBS : PVE)[p];
    if (data === undefined) {
      res.writeHead(501).end('{}');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});

after(() => server.close());

const pve = (extra = {}) => ({
  id: crypto.randomUUID(),
  type: 'pve',
  host: '127.0.0.1',
  port,
  tokenId: 'monitor@pve!t',
  tokenSecret: 'secret',
  verifyTls: false,
  fingerprint: '',
  ...extra,
});

test('PVE: raccoglie nodi, dischi, pool ZFS e storage', async () => {
  const r = await collectPve(pve());
  assert.ok(seenAuth.includes('PVEAPIToken=monitor@pve!t=secret'));
  assert.equal(r.version, 'PVE 8.3.2');
  assert.deepEqual(
    r.nodes.map((n) => [n.name, n.online]),
    [
      ['pve1', true],
      ['pve2', false],
    ],
  );
  assert.equal(r.disks.find((d) => d.devpath === '/dev/sdb').health, 'FAILED');
  assert.equal(r.disks[0].wearout, null);
  assert.equal(r.pools[0].health, 'DEGRADED');
  assert.equal(r.pools[0].devices[0].children[1].state, 'FAULTED');
  assert.equal(r.guests.vmRunning, 1);
  assert.equal(r.cluster.quorate, true);
});

test('PVE: token errato => errore di autenticazione', async () => {
  await assert.rejects(collectPve(pve({ tokenSecret: 'wrong' })), /Autenticazione fallita/);
});

test('PVE: fingerprint corretto accettato, errato rifiutato', async () => {
  const ok = await collectPve(pve({ fingerprint }));
  assert.equal(ok.nodes.length, 2);
  await assert.rejects(
    collectPve(pve({ fingerprint: fingerprint.replace(/^../, fingerprint.startsWith('00') ? '11' : '00') })),
    /Fingerprint/,
  );
});

test('PVE: verifica TLS attiva con certificato self-signed => errore chiaro', async () => {
  await assert.rejects(collectPve(pve({ verifyTls: true })), /self-signed|certific/i);
});

test('PBS: header PBSAPIToken e dati datastore/dischi', async () => {
  const r = await collectPbs({
    id: 'pbs1',
    name: 'Backup',
    type: 'pbs',
    host: '127.0.0.1',
    port,
    tokenId: 'monitor@pbs!t',
    tokenSecret: 'secret',
    verifyTls: false,
    fingerprint: '',
  });
  assert.ok(seenAuth.includes('PBSAPIToken=monitor@pbs!t:secret'));
  assert.equal(r.version, 'PBS 3.3.2');
  assert.equal(r.disks[0].health, 'PASSED');
  assert.equal(r.storages[0].name, 'main');
  assert.equal(r.failedTasks[0].type, 'verificationjob');
  assert.equal(r.pools.length, 0); // 501 => ZFS assente, nessun warning
  assert.equal(r.warnings.length, 0);
});

test('server spento => connessione rifiutata', async () => {
  await assert.rejects(collectPve(pve({ port: 1 })), /rifiutata|raggiungibile/);
});
