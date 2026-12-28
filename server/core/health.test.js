import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../config.js';
import { evaluate as evaluateWith } from './health.js';
import { computeHealthScore, findBadDevices } from '../../shared/health.js';
import { normalizeNodeCert } from '../collectors/normalize.js';
import { parseAgentReport } from '../agent/report.js';

const evaluate = (snapshot) => evaluateWith(snapshot, config.thresholds);

const base = () => ({
  reachable: true,
  nodes: [{ name: 'pve1', online: true }],
  cluster: null,
  disks: [],
  pools: [],
  storages: [],
  failedTasks: [],
  ceph: null,
  warnings: [],
});

test('server non raggiungibile => offline', () => {
  const r = evaluate({ ...base(), reachable: false, error: 'timeout' });
  assert.equal(r.status, 'offline');
});

test('tutto sano => ok', () => {
  const s = base();
  s.disks.push({ node: 'pve1', devpath: '/dev/sda', health: 'PASSED', wearout: 98 });
  s.pools.push({
    node: 'pve1',
    name: 'rpool',
    health: 'ONLINE',
    size: 100,
    alloc: 10,
    errors: 'No known data errors',
    devices: [],
  });
  assert.deepEqual(evaluate(s), { status: 'ok', issues: [] });
});

test('disco SMART FAILED => critico', () => {
  const s = base();
  s.disks.push({
    node: 'pve1',
    devpath: '/dev/sdb',
    model: 'X',
    serial: 'S1',
    health: 'FAILED',
    wearout: null,
  });
  const r = evaluate(s);
  assert.equal(r.status, 'critical');
  assert.match(r.issues[0].message, /SMART FAILED.*\/dev\/sdb.*S1/);
});

test('SSD usurato => warning', () => {
  const s = base();
  s.disks.push({ node: 'pve1', devpath: '/dev/nvme0n1', health: 'PASSED', wearout: 15 });
  assert.equal(evaluate(s).status, 'warning');
});

test('pool DEGRADED con disco FAULTED => critico e indica il disco', () => {
  const s = base();
  s.pools.push({
    node: 'pve1',
    name: 'tank',
    health: 'DEGRADED',
    size: 100,
    alloc: 10,
    errors: 'No known data errors',
    devices: [
      {
        name: 'mirror-0',
        state: 'DEGRADED',
        leaf: false,
        children: [
          { name: 'sda', state: 'ONLINE', read: 0, write: 0, cksum: 0, leaf: true, children: [] },
          {
            name: 'sdb',
            state: 'FAULTED',
            read: 0,
            write: 12,
            cksum: 0,
            msg: 'too many errors',
            leaf: true,
            children: [],
          },
        ],
      },
    ],
  });
  const r = evaluate(s);
  assert.equal(r.status, 'critical');
  assert.ok(r.issues.some((i) => /tank DEGRADATO/.test(i.message)));
  assert.ok(r.issues.some((i) => /Disco sdb nel pool tank: FAULTED/.test(i.message)));
});

test('errori di checksum su pool ONLINE => warning', () => {
  const bad = findBadDevices([
    {
      name: 'raidz1-0',
      state: 'ONLINE',
      leaf: false,
      children: [
        { name: 'sdc', state: 'ONLINE', read: 0, write: 0, cksum: '1.2K', leaf: true, children: [] },
      ],
    },
  ]);
  assert.equal(bad.length, 1);
  assert.equal(bad[0].name, 'sdc');
});

test('nodo offline e storage pieno', () => {
  const s = base();
  s.nodes.push({ name: 'pve2', online: false });
  s.storages.push({ node: 'pve1', name: 'local', total: 100, used: 97, active: true });
  const r = evaluate(s);
  assert.equal(r.status, 'critical');
  assert.equal(r.issues.length, 2);
});

test('temperatura disco, errori SMART pre-guasto e resilvering ZFS', () => {
  const s = base();
  s.disks.push({
    node: 'pve1',
    devpath: '/dev/sda',
    model: 'Exos',
    serial: 'S9',
    health: 'PASSED',
    wearout: null,
    temp: 66,
    reallocated: 5,
    pending: 1,
  });
  s.pools.push({
    node: 'pve1',
    name: 'rpool',
    health: 'ONLINE',
    size: 100,
    alloc: 10,
    errors: 'No known data errors',
    scan: 'resilver in progress since Sun Dec 27 20:00:00 2026',
    devices: [],
  });
  const r = evaluate(s);
  assert.equal(r.status, 'critical');
  assert.ok(r.issues.some((i) => /Temperatura disco critica \(66°C\)/.test(i.message)));
  assert.ok(
    r.issues.some((i) => /Errori SMART pre-guasto.*5 settori riallocati.*1 settori pendenti/.test(i.message)),
  );
  assert.ok(r.issues.some((i) => /resilver.*in corso/i.test(i.message)));
});

test('profilo essenziale: controlla online, dischi e RAID ma ignora avvisi di backup e previsioni', () => {
  const s = {
    ...base(),
    profile: 'essential',
    backups: {
      complete: true,
      guests: [{ vmid: '101', name: 'web', type: 'VM', node: 'pve1', inJob: false, last: null }],
    },
    failedTasks: [
      { node: 'pve1', type: 'vzdump', id: '101', status: 'error', starttime: Date.now() / 1000 - 60 },
    ],
    forecasts: [
      {
        key: 'st|pve1|local',
        label: 'Storage local',
        name: 'local',
        node: 'pve1',
        daysToFull: 5,
        alert: true,
      },
    ],
  };
  assert.deepEqual(evaluate(s), { status: 'ok', issues: [] });

  // ma un disco guasto o RAID degradato continua a scattare subito
  s.disks.push({ node: 'pve1', devpath: '/dev/sdb', health: 'FAILED', wearout: null });
  assert.equal(evaluate(s).status, 'critical');
});

test('certificati TLS: normalizzazione priorità pveproxy-ssl.pem e soglie 30g/7g/scaduto', () => {
  const nowSec = Math.floor(Date.now() / 1000);
  // su PVE vince pveproxy-ssl.pem (ACME) rispetto a pve-ssl.pem e viene ignorata la root CA
  const chosen = normalizeNodeCert('pve1', [
    { filename: 'pve-root-ca.pem', issuer: '/CN=Proxmox', notafter: nowSec + 3650 * 86400 },
    { filename: 'pve-ssl.pem', issuer: '/CN=Proxmox', notafter: nowSec + 400 * 86400 },
    {
      filename: 'pveproxy-ssl.pem',
      issuer: "/C=US/O=Let's Encrypt/CN=R11",
      subject: '/CN=pve1.example.it',
      notafter: nowSec + 20 * 86400 + 3600,
    },
  ]);
  assert.equal(chosen.filename, 'pveproxy-ssl.pem');
  assert.equal(chosen.kind, 'acme');

  // > 30 giorni: ok
  const okSnap = { ...base(), certs: [{ ...chosen, notAfter: nowSec + 60 * 86400 }] };
  assert.deepEqual(evaluate(okSnap), { status: 'ok', issues: [] });

  // <= 30 giorni: warning
  const warnSnap = { ...base(), certs: [chosen] };
  const warnRes = evaluate(warnSnap);
  assert.equal(warnRes.status, 'warning');
  assert.equal(warnRes.issues[0].category, 'cert');
  assert.equal(warnRes.issues[0].id, 'tls-cert|pve1');
  assert.match(warnRes.issues[0].message, /in scadenza tra 20 giorni/);

  // <= 7 giorni: critical
  const critSnap = { ...base(), certs: [{ ...chosen, notAfter: nowSec + 5 * 86400 + 3600 }] };
  const critRes = evaluate(critSnap);
  assert.equal(critRes.status, 'critical');
  assert.match(critRes.issues[0].message, /in scadenza tra 5 giorni/);

  // già scaduto: critical con SCADUTO
  const expSnap = { ...base(), certs: [{ ...chosen, notAfter: nowSec - 2 * 86400 - 3600 }] };
  const expRes = evaluate(expSnap);
  assert.equal(expRes.status, 'critical');
  assert.match(expRes.issues[0].message, /SCADUTO/);
});

test('UPS (NUT e apcupsd) e Health Score globale 0..100', () => {
  const nutReport = parseAgentReport(
    '===PP:meta===\nagent_version=14\nhostname=pve1\nproduct=pve\n' +
      '===PP:ups===\ndriver=nut\nups.model: APC Smart-UPS\nups.status: OB\nbattery.charge: 48\nups.load: 40\nbattery.runtime: 1200\n',
  );
  assert.equal(nutReport.ups.driver, 'nut');
  assert.equal(nutReport.ups.onBattery, true);
  assert.equal(nutReport.ups.chargePct, 48);
  assert.equal(nutReport.ups.runtimeMin, 20);
  assert.equal(nutReport.ups.health, 'critical');

  const apcReport = parseAgentReport(
    '===PP:meta===\nagent_version=14\nhostname=pve2\nproduct=pve\n' +
      '===PP:ups===\ndriver=apcupsd\nMODEL : Back-UPS RS 1500\nSTATUS : ONLINE\nBCHARGE : 100.0 Percent\nLOADPCT : 90.0 Percent\nTIMELEFT : 31.2 Minutes\n',
  );
  assert.equal(apcReport.ups.driver, 'apcupsd');
  assert.equal(apcReport.ups.onBattery, false);
  assert.equal(apcReport.ups.loadPct, 90);
  assert.equal(apcReport.ups.health, 'warning');

  const critRes = evaluate({ ...base(), ups: [{ node: 'pve1', ...nutReport.ups }] });
  assert.equal(critRes.status, 'critical');
  assert.equal(critRes.issues[0].category, 'ups');
  assert.match(critRes.issues[0].message, /BATTERIA.*48%.*20 min/);

  const warnRes = evaluate({ ...base(), ups: [{ node: 'pve2', ...apcReport.ups }] });
  assert.equal(warnRes.status, 'warning');
  assert.match(warnRes.issues[0].message, /Carico UPS elevato.*90%/);

  // Health Score: server sano = 100, con UPS critico scende sotto 100
  assert.equal(computeHealthScore([base()], config.thresholds).score, 100);
  assert.ok(
    computeHealthScore([{ ...base(), ups: [{ node: 'pve1', ...nutReport.ups }] }], config.thresholds).score <
      100,
  );
});
