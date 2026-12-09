/**
 * Modalità demo (DEMO_MODE=1): dati simulati per provare l'interfaccia senza server reali.
 * Nessuna connessione verso Proxmox viene effettuata.
 */
import { listServers, createServer } from './store.js';
import { ingestReport } from './agent/store.js';
import { refreshHwRaid } from './poller.js';
import * as fx from './agent/fixtures.js';

const GB = 1024 ** 3;
const TB = 1024 ** 4;
const now = () => Math.floor(Date.now() / 1000);
const jitter = (v, p = 0.08) => Math.max(0, Math.min(1, v + (Math.random() - 0.5) * p));

const disk = (node, devpath, model, serial, size, type, health = 'PASSED', wearout = null, used = 'ZFS') => ({
  node, devpath, model, vendor: '', serial, size, type, health, rawHealth: health, wearout, used, rpm: type === 'hdd' ? 7200 : 0,
});

const mirror = (name, a, b, bState = 'ONLINE', extra = {}) => ({
  name, state: bState === 'ONLINE' ? 'ONLINE' : 'DEGRADED', read: 0, write: 0, cksum: 0, msg: '', leaf: false,
  children: [
    { name: a, state: 'ONLINE', read: 0, write: 0, cksum: 0, msg: '', leaf: true, children: [] },
    { name: b, state: bState, read: extra.read ?? 0, write: extra.write ?? 0, cksum: extra.cksum ?? 0, msg: extra.msg || '', leaf: true, children: [] },
  ],
});

const demoData = {
  'pve-cluster.demo': () => ({
    version: 'PVE 8.3.2',
    latencyMs: 12 + Math.round(Math.random() * 8),
    cluster: { name: 'produzione', quorate: true, nodes: 3 },
    nodes: [
      { name: 'pve01', online: true, status: 'online', cpu: jitter(0.34), maxcpu: 32, mem: 98 * GB, maxmem: 128 * GB, uptime: 3_888_000 },
      { name: 'pve02', online: true, status: 'online', cpu: jitter(0.52), maxcpu: 32, mem: 112 * GB, maxmem: 128 * GB, uptime: 3_887_000 },
      { name: 'pve03', online: false, status: 'offline', cpu: null, maxcpu: 32, mem: null, maxmem: 128 * GB, uptime: null },
    ],
    disks: [
      disk('pve01', '/dev/nvme0n1', 'Samsung PM9A3 1.92TB', 'S64HNE0R512345', 1.92 * TB, 'nvme', 'PASSED', 96),
      disk('pve01', '/dev/nvme1n1', 'Samsung PM9A3 1.92TB', 'S64HNE0R512346', 1.92 * TB, 'nvme', 'PASSED', 95),
      disk('pve01', '/dev/sda', 'Seagate Exos X18 16TB', 'ZR5A1B2C', 16 * TB, 'hdd', 'PASSED', null),
      disk('pve01', '/dev/sdb', 'Seagate Exos X18 16TB', 'ZR5A1B2D', 16 * TB, 'hdd', 'FAILED', null),
      disk('pve02', '/dev/nvme0n1', 'Intel D7-P5520 3.84TB', 'PHAX1234005', 3.84 * TB, 'nvme', 'PASSED', 88),
      disk('pve02', '/dev/nvme1n1', 'Intel D7-P5520 3.84TB', 'PHAX1234006', 3.84 * TB, 'nvme', 'PASSED', 17),
      disk('pve02', '/dev/sda', 'Kingston DC600M 480GB', '50026B7686A1', 480 * GB, 'ssd', 'PASSED', 99, 'BIOS boot'),
    ],
    pools: [
      { node: 'pve01', name: 'rpool', health: 'ONLINE', size: 1.9 * TB, alloc: 0.62 * TB, free: 1.28 * TB, frag: 9, dedup: 1, status: '', action: '', scan: 'scrub repaired 0B in 00:12:31 with 0 errors', errors: 'No known data errors',
        devices: [mirror('mirror-0', 'nvme-Samsung_PM9A3_S64HNE0R512345-part3', 'nvme-Samsung_PM9A3_S64HNE0R512346-part3')] },
      { node: 'pve01', name: 'tank', health: 'DEGRADED', size: 16 * TB, alloc: 9.1 * TB, free: 6.9 * TB, frag: 21, dedup: 1,
        status: 'One or more devices are faulted in response to persistent errors. Sufficient replicas exist for the pool to continue functioning in a degraded state.',
        action: "Replace the faulted device, or use 'zpool clear' to mark the device repaired.", scan: 'scrub repaired 0B in 08:41:10 with 0 errors', errors: 'No known data errors',
        devices: [mirror('mirror-0', 'ata-ST16000NM000J_ZR5A1B2C', 'ata-ST16000NM000J_ZR5A1B2D', 'FAULTED', { read: 3, write: 214, cksum: 0, msg: 'too many errors' })] },
      { node: 'pve02', name: 'rpool', health: 'ONLINE', size: 3.8 * TB, alloc: 2.1 * TB, free: 1.7 * TB, frag: 14, dedup: 1, status: '', action: '', scan: 'scrub repaired 0B in 00:31:02 with 0 errors', errors: 'No known data errors',
        devices: [mirror('mirror-0', 'nvme-INTEL_PHAX1234005-part3', 'nvme-INTEL_PHAX1234006-part3')] },
    ],
    storages: [
      { node: 'pve01', name: 'local-zfs', type: 'zfspool', total: 1.8 * TB, used: 0.6 * TB, active: true, shared: false },
      { node: 'pve01', name: 'tank', type: 'zfspool', total: 15.5 * TB, used: 9.1 * TB, active: true, shared: false },
      { node: 'pve02', name: 'local-zfs', type: 'zfspool', total: 3.7 * TB, used: 2.1 * TB, active: true, shared: false },
      { node: 'pve01', name: 'nfs-iso', type: 'nfs', total: 4 * TB, used: 3.5 * TB, active: true, shared: true },
      { node: 'pve01', name: 'pbs-main', type: 'pbs', total: 40 * TB, used: 36.9 * TB, active: true, shared: true },
    ],
    guests: { vmRunning: 23, vmTotal: 27, ctRunning: 11, ctTotal: 12 },
    failedTasks: [{ node: 'pve02', type: 'vzdump', id: '114', user: 'root@pam', status: 'job errors', starttime: now() - 5 * 3600, endtime: now() - 5 * 3600 + 900 }],
    ceph: null,
    warnings: [],
  }),
  'pve-lab.demo': () => ({
    version: 'PVE 8.3.2',
    latencyMs: 4 + Math.round(Math.random() * 4),
    cluster: null,
    nodes: [{ name: 'lab', online: true, status: 'online', cpu: jitter(0.08), maxcpu: 12, mem: 21 * GB, maxmem: 64 * GB, uptime: 1_209_600 }],
    disks: [
      disk('lab', '/dev/nvme0n1', 'WD Red SN700 1TB', '22123A801234', 1 * TB, 'nvme', 'PASSED', 97),
      disk('lab', '/dev/sda', 'WD Red Plus 8TB', 'VGH1ABCD', 8 * TB, 'hdd', 'PASSED', null),
      disk('lab', '/dev/sdb', 'WD Red Plus 8TB', 'VGH1ABCE', 8 * TB, 'hdd', 'PASSED', null),
      disk('lab', '/dev/sdc', 'WD Red Plus 8TB', 'VGH1ABCF', 8 * TB, 'hdd', 'PASSED', null),
    ],
    pools: [
      { node: 'lab', name: 'data', health: 'ONLINE', size: 21.8 * TB, alloc: 7.4 * TB, free: 14.4 * TB, frag: 3, dedup: 1, status: '', action: '', scan: 'scrub repaired 0B in 05:02:44 with 0 errors', errors: 'No known data errors',
        devices: [{ name: 'raidz1-0', state: 'ONLINE', read: 0, write: 0, cksum: 0, msg: '', leaf: false, children: ['VGH1ABCD', 'VGH1ABCE', 'VGH1ABCF'].map((s) => ({ name: `ata-WDC_WD80EFZZ_${s}`, state: 'ONLINE', read: 0, write: 0, cksum: 0, msg: '', leaf: true, children: [] })) }] },
    ],
    storages: [
      { node: 'lab', name: 'local', type: 'dir', total: 94 * GB, used: 18 * GB, active: true, shared: false },
      { node: 'lab', name: 'data', type: 'zfspool', total: 14.3 * TB, used: 4.9 * TB, active: true, shared: false },
    ],
    guests: { vmRunning: 5, vmTotal: 8, ctRunning: 6, ctTotal: 6 },
    failedTasks: [],
    ceph: null,
    warnings: [],
  }),
  'pbs.demo': () => ({
    version: 'PBS 3.3.2',
    latencyMs: 9 + Math.round(Math.random() * 6),
    cluster: null,
    nodes: [{ name: 'Backup principale', online: true, status: 'online', cpu: jitter(0.12), maxcpu: 16, mem: 22 * GB, maxmem: 64 * GB, uptime: 5_184_000 }],
    disks: [
      ...['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map((s) => disk('Backup principale', `/dev/sd${String.fromCharCode(96 + Number(s[1]))}`, 'Toshiba MG09 18TB', `X2K0${s}FV`, 18 * TB, 'hdd')),
      disk('Backup principale', '/dev/nvme0n1', 'Micron 7450 PRO 960GB', '2241E6A1B2C3', 960 * GB, 'nvme', 'PASSED', 91, 'special'),
    ],
    pools: [
      { node: 'Backup principale', name: 'backup', health: 'ONLINE', size: 98 * TB, alloc: 88.6 * TB, free: 9.4 * TB, frag: 31, dedup: 1, status: '', action: '', scan: 'scrub repaired 0B in 1 days 02:11:05 with 0 errors', errors: 'No known data errors',
        devices: [{ name: 'raidz2-0', state: 'ONLINE', read: 0, write: 0, cksum: 0, msg: '', leaf: false, children: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map((s) => ({ name: `ata-TOSHIBA_MG09ACA18TE_X2K0${s}FV`, state: 'ONLINE', read: 0, write: 0, cksum: s === 'A4' ? 2 : 0, msg: '', leaf: true, children: [] })) }] },
    ],
    storages: [
      { node: 'Backup principale', name: 'main', type: 'datastore', total: 40 * TB, used: 36.9 * TB, active: true, error: '', shared: false, estimatedFull: now() + 21 * 86400 },
      { node: 'Backup principale', name: 'offsite-sync', type: 'datastore', total: 20 * TB, used: 8.2 * TB, active: true, error: '', shared: false, estimatedFull: null },
    ],
    guests: null,
    failedTasks: [{ node: 'Backup principale', type: 'verificationjob', id: 'main:v-weekly', user: 'root@pam', status: 'verification failed - please check the log for details', starttime: now() - 3 * 3600, endtime: now() - 2 * 3600 }],
    ceph: null,
    warnings: [],
  }),
};

async function demoCollect(server) {
  await new Promise((r) => setTimeout(r, 150 + Math.random() * 300));
  const make = demoData[server.host];
  if (!make) {
    const err = new Error('Host non raggiungibile');
    throw err;
  }
  return make();
}

export const demoCollectors = { pve: demoCollect, pbs: demoCollect };

export function seedDemoServers() {
  if (listServers().length) return;
  const base = { tokenId: 'monitor@pve!dashboard', tokenSecret: 'demo', verifyTls: false, fingerprint: '', enabled: true };
  createServer({ ...base, name: 'Cluster Produzione', type: 'pve', host: 'pve-cluster.demo', port: 8006 });
  createServer({ ...base, name: 'Laboratorio', type: 'pve', host: 'pve-lab.demo', port: 8006 });
  createServer({ ...base, name: 'Backup principale', type: 'pbs', host: 'pbs.demo', port: 8007, tokenId: 'monitor@pbs!dashboard' });
  createServer({ ...base, name: 'Backup offsite', type: 'pbs', host: 'pbs-offsite.demo', port: 8007, tokenId: 'monitor@pbs!dashboard' });
}

/** Simula gli agent RAID: report generati dagli output di esempio dei tool, passati dal parser reale. */
export function startDemoAgents() {
  const send = () => {
    for (const s of listServers()) {
      const reports = {
        'pve-cluster.demo': [
          fx.report({ host: 'pve02', sections: { lspci: '02:00.0 RAID bus controller [0104]: Broadcom / LSI MegaRAID SAS-3 3108 [Invader] [1000:005d]', storcli_ctrl: fx.storcliCtrl, storcli_pd: fx.storcliPd, tools: 'perccli64' } }),
        ],
        'pve-lab.demo': [fx.report({ host: 'lab', sections: { mdstat: fx.mdstatOk, tools: '' } })],
        'pbs.demo': [fx.report({ host: 'pbs01', sections: { lspci: '03:00.0 RAID bus controller [0104]: Hewlett-Packard Company Smart Array Gen9 Controllers [103c:3239]', ssacli_status: fx.ssacliStatus, ssacli_config: fx.ssacliConfig, tools: 'ssacli' } })],
      }[s.host];
      if (!reports) continue;
      for (const r of reports) ingestReport(s.id, r);
      refreshHwRaid(s);
    }
  };
  setTimeout(send, 1500);
  setInterval(send, 60 * 1000);
}
