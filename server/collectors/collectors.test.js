import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { collectPve as collectPveWith } from './pve.js';
import { collectPbs as collectPbsWith } from './pbs.js';
import { createClient } from './api-client.js';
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

// come fa il ciclo di controllo: un client per controllo, chiuso alla fine
const withClient = (collect) => async (server) => {
  const api = createClient(server, { timeoutMs: 5000 });
  try {
    return await collect(server, { api });
  } finally {
    api.close();
  }
};
const collectPve = withClient(collectPveWith);
const collectPbs = withClient(collectPbsWith);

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
  // con il certificato sbagliato la richiesta non parte: il token non arriva a un server non verificato
  const sent = seenAuth.length;
  await assert.rejects(
    collectPve(pve({ fingerprint: fingerprint.replace(/^../, fingerprint.startsWith('00') ? '11' : '00') })),
    /Fingerprint/,
  );
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(seenAuth.length, sent);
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

test('risposte anomale: i campi hanno sempre il tipo previsto, niente errori', async () => {
  const weird = {
    '/version': { version: { a: 1 } },
    '/cluster/status': 'non un elenco',
    '/nodes': [null, 7, { node: 'pve1', status: 'online', cpu: 'x', mem: {} }, { node: ['a'] }],
    '/cluster/resources': [
      { type: 'qemu', vmid: { x: 1 } },
      { type: 'qemu', vmid: 100, name: ['vm'] },
    ],
    '/cluster/tasks': { not: 'a list' },
    '/cluster/ceph/status': { health: 'testo' },
    '/nodes/pve1/disks/list': [{ devpath: {}, model: ['m'], size: '12x', health: 3, wearout: 'N/A' }, 'x'],
    '/nodes/pve1/disks/zfs': [{ name: 'tank\u001b[31m', health: {}, size: [] }],
    '/nodes/pve1/disks/zfs/tank%20%5B31m': { children: [{ name: 5, children: 'x' }] },
    '/nodes/pve1/storage': [{ storage: {}, total: 'tanto', content: 7, active: 1 }],
    '/cluster/backup-info/not-backed-up': 'no',
  };
  const api = {
    get: async (p) => {
      if (!(p in weird)) throw new Error(`HTTP 501 su ${p}`);
      return weird[p];
    },
  };
  const r = await collectPveWith({}, { api });
  assert.equal(r.version, 'PVE ');
  assert.equal(r.cluster, null);
  assert.deepEqual(r.nodes, [
    {
      name: 'pve1',
      online: true,
      status: 'online',
      cpu: null,
      maxcpu: null,
      mem: null,
      maxmem: null,
      uptime: null,
    },
  ]);
  const flat = (v) => (v && typeof v === 'object' ? Object.values(v).flatMap(flat) : [v]);
  const disk = r.disks[0];
  assert.deepEqual(
    [disk.devpath, disk.model, disk.size, disk.health, disk.wearout],
    ['/dev/', '', null, 'UNKNOWN', null],
  );
  assert.equal(r.pools[0].name, 'tank [31m'); // caratteri di controllo tolti
  assert.equal(r.storages[0].name, '');
  assert.equal(r.guests.vmTotal, 2);
  assert.deepEqual(
    r.backups.guests.map((g) => [g.vmid, g.name]),
    [['100', '']],
  );
  // nessun oggetto o array dove ci si aspetta testo o numeri
  for (const item of [...r.nodes, ...r.disks, ...r.storages, ...r.failedTasks, ...r.backups.guests])
    assert.ok(
      Object.values(item).every((v) => v === null || typeof v !== 'object'),
      JSON.stringify(item),
    );
  assert.ok(flat(r.pools).every((v) => v === null || typeof v !== 'object'));
});
