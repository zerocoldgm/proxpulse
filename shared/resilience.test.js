import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeBackup321,
  findFragilePoints,
  raidLevelTolerance,
  simulateFailures,
  vdevTolerance,
} from './resilience.js';

const mockCluster = () => ({
  id: 'srv-1',
  name: 'Cluster produzione',
  site: 'Milano',
  type: 'pve',
  reachable: true,
  cluster: { name: 'milano', quorate: true, nodes: 3 },
  nodes: [
    { name: 'pve01', online: true },
    { name: 'pve02', online: true },
    { name: 'pve03', online: false },
  ],
  disks: [
    { node: 'pve01', devpath: '/dev/nvme0n1', serial: 'N1', health: 'PASSED' },
    { node: 'pve01', devpath: '/dev/nvme1n1', serial: 'N2', health: 'PASSED' },
    { node: 'pve01', devpath: '/dev/sda', serial: 'S1', health: 'PASSED' },
    { node: 'pve01', devpath: '/dev/sdb', serial: 'S2', health: 'FAILED' },
  ],
  pools: [
    {
      node: 'pve01',
      name: 'rpool',
      health: 'ONLINE',
      devices: [
        {
          name: 'mirror-0',
          state: 'ONLINE',
          leaf: false,
          children: [
            { name: 'nvme-N1', state: 'ONLINE', leaf: true, read: 0, write: 0, cksum: 0 },
            { name: 'nvme-N2', state: 'ONLINE', leaf: true, read: 0, write: 0, cksum: 0 },
          ],
        },
      ],
    },
    {
      node: 'pve01',
      name: 'tank',
      health: 'DEGRADED',
      devices: [
        {
          name: 'mirror-0',
          state: 'DEGRADED',
          leaf: false,
          children: [
            { name: 'ata-S1', state: 'ONLINE', leaf: true, read: 0, write: 0, cksum: 0 },
            { name: 'ata-S2', state: 'FAULTED', leaf: true, read: 1, write: 5, cksum: 0 },
          ],
        },
      ],
    },
  ],
  storages: [
    { name: 'local-zfs', type: 'zfspool', active: true, content: 'images' },
    { name: 'pbs-milano', type: 'pbs', active: true, content: 'backup' },
  ],
  guests: { vmRunning: 20, vmTotal: 22, ctRunning: 5, ctTotal: 5 },
  backups: {
    complete: true,
    guests: [
      { vmid: 100, name: 'web', type: 'VM', inJob: true, last: Math.floor(Date.now() / 1000) - 3600 },
      { vmid: 126, name: 'web03', type: 'VM', inJob: false, last: null },
    ],
  },
  hwraid: [],
});

test('tolleranza ZFS e livelli RAID hardware', () => {
  assert.equal(vdevTolerance('mirror-0', 2), 1);
  assert.equal(vdevTolerance('raidz1-0', 3), 1);
  assert.equal(vdevTolerance('raidz2-0', 6), 2);
  assert.equal(vdevTolerance('stripe', 1), 0);
  assert.equal(raidLevelTolerance('RAID 0', 2), 0);
  assert.equal(raidLevelTolerance('RAID 5', 4), 1);
  assert.equal(raidLevelTolerance('RAID 6', 6), 2);
  assert.equal(raidLevelTolerance('RAID 10', 4), 1);
});

test('simulatore guasti: mirror degradato => perdita dati, caduta nodo => perdita quorum', () => {
  const srv = mockCluster();

  // Simula rottura dell'unico disco rimasto su "tank" (già degradato) => DISASTRO
  const diskRes = simulateFailures(srv, { failedDiskIds: ['disk:pve01:/dev/sda'] });
  assert.equal(diskRes.verdict, 'disaster');
  assert.match(diskRes.headline, /PERDITA DATI/);
  assert.equal(diskRes.impacts.find((i) => i.name === 'tank').status, 'data_loss');

  // Simula caduta di pve02 su cluster 3 nodi con pve03 già offline => QUORUM PERSO
  const nodeRes = simulateFailures(srv, { failedNodes: ['pve02'] });
  assert.equal(nodeRes.verdict, 'disaster');
  assert.equal(nodeRes.quorum.status, 'lost');
  assert.match(nodeRes.headline, /PERDITA DI QUORUM/);

  // Simula rottura 1 NVMe su rpool (mirror sano): tank ha già 0 ridondanza ma rpool regge
  const nvmeRes = simulateFailures(srv, { failedDiskIds: ['disk:pve01:/dev/nvme0n1'] });
  assert.equal(nvmeRes.impacts.find((i) => i.name === 'rpool').status, 'no_redundancy');
});

test('findFragilePoints e analyzeBackup321 individuano subito fragilità e VM scoperte', () => {
  const srv = mockCluster();
  const fragile = findFragilePoints([srv]);
  assert.ok(
    fragile.some((f) => f.id.startsWith('quorum:')),
    'rileva quorum al limite 2/3',
  );
  assert.ok(
    fragile.some((f) => f.id.includes(':tank:')),
    'rileva pool tank a zero ridondanza',
  );

  const b321 = analyzeBackup321([srv]);
  assert.equal(b321.length, 1);
  assert.equal(b321[0].rules.media2, true);
  assert.equal(b321[0].uncovered.length, 1);
  assert.equal(b321[0].uncovered[0].vmid, 126);
});
