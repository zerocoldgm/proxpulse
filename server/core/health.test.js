import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../config.js';
import { evaluate as evaluateWith } from './health.js';
import { findBadDevices } from '../../shared/health.js';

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
