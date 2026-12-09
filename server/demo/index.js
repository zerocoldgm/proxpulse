/**
 * Modalità demo (DEMO_MODE=1): quattro sedi simulate che inviano report come veri agent.
 * I report passano dallo stesso parser e dagli stessi collector usati in produzione.
 * Nessuna connessione verso l'esterno.
 */
import { listServers, createServer } from '../core/servers.js';
import { parseAgentReport, AGENT_VERSION } from '../agent/report.js';
import { storeReport } from '../agent/reports.js';
import { pollOne } from '../core/poller.js';
import * as hw from '../fixtures/hwraid.js';

const GB = 1024 ** 3;
const TB = 1024 ** 4;
const now = () => Math.floor(Date.now() / 1000);
const jitter = (v, p = 0.08) => Math.max(0, Math.min(1, v + (Math.random() - 0.5) * p));

const leaf = (name, state = 'ONLINE', extra = {}) => ({
  name,
  state,
  read: 0,
  write: 0,
  cksum: 0,
  leaf: 1,
  ...extra,
});
const vdev = (name, children, state = 'ONLINE') => ({ name, state, read: 0, write: 0, cksum: 0, children });
const zfsDetail = (name, state, children, extra = {}) => ({
  name,
  state,
  errors: 'No known data errors',
  scan: 'scrub repaired 0B in 03:12:31 with 0 errors',
  children: [vdev(name, children, state)],
  ...extra,
});
const pveDisk = (devpath, model, serial, size, type, health = 'PASSED', wearout = 'N/A', used = 'ZFS') => ({
  devpath,
  model,
  serial,
  size,
  type,
  health,
  wearout,
  used,
});

/* ---------------- Sede Milano: cluster PVE a 3 nodi ---------------- */

const milanoCluster = () => ({
  '/version': { version: '8.3.2', release: '8.3' },
  '/cluster/status': [{ type: 'cluster', name: 'milano', quorate: 1, nodes: 3 }],
  '/nodes': [
    {
      node: 'pve01',
      status: 'online',
      cpu: jitter(0.34),
      maxcpu: 32,
      mem: 98 * GB,
      maxmem: 128 * GB,
      uptime: 3_888_000,
    },
    {
      node: 'pve02',
      status: 'online',
      cpu: jitter(0.52),
      maxcpu: 32,
      mem: 112 * GB,
      maxmem: 128 * GB,
      uptime: 3_887_000,
    },
    { node: 'pve03', status: 'offline', maxcpu: 32, maxmem: 128 * GB },
  ],
  '/cluster/resources': [
    ...Array.from({ length: 27 }, (_, i) => ({ type: 'qemu', status: i < 23 ? 'running' : 'stopped' })),
    ...Array.from({ length: 12 }, (_, i) => ({ type: 'lxc', status: i < 11 ? 'running' : 'stopped' })),
  ],
  '/cluster/tasks': [
    {
      node: 'pve02',
      type: 'vzdump',
      id: '114',
      user: 'root@pam',
      status: 'job errors',
      starttime: now() - 5 * 3600,
      endtime: now() - 5 * 3600 + 900,
    },
  ],
});

const milanoPve01 = () => ({
  ...milanoCluster(),
  '/nodes/pve01/disks/list': [
    pveDisk('/dev/nvme0n1', 'Samsung PM9A3 1.92TB', 'S64HNE0R512345', 1.92 * TB, 'nvme', 'PASSED', 96),
    pveDisk('/dev/nvme1n1', 'Samsung PM9A3 1.92TB', 'S64HNE0R512346', 1.92 * TB, 'nvme', 'PASSED', 95),
    pveDisk('/dev/sda', 'Seagate Exos X18 16TB', 'ZR5A1B2C', 16 * TB, 'hdd'),
    pveDisk('/dev/sdb', 'Seagate Exos X18 16TB', 'ZR5A1B2D', 16 * TB, 'hdd', 'FAILED'),
  ],
  '/nodes/pve01/disks/zfs': [
    { name: 'rpool', health: 'ONLINE', size: 1.9 * TB, alloc: 0.62 * TB, free: 1.28 * TB, frag: 9, dedup: 1 },
    { name: 'tank', health: 'DEGRADED', size: 16 * TB, alloc: 9.1 * TB, free: 6.9 * TB, frag: 21, dedup: 1 },
  ],
  '/nodes/pve01/disks/zfs/rpool': zfsDetail('mirror-0', 'ONLINE', [
    leaf('nvme-Samsung_PM9A3_S64HNE0R512345-part3'),
    leaf('nvme-Samsung_PM9A3_S64HNE0R512346-part3'),
  ]),
  '/nodes/pve01/disks/zfs/tank': {
    ...zfsDetail('mirror-0', 'DEGRADED', [
      leaf('ata-ST16000NM000J_ZR5A1B2C'),
      leaf('ata-ST16000NM000J_ZR5A1B2D', 'FAULTED', { read: 3, write: 214, msg: 'too many errors' }),
    ]),
    state: 'DEGRADED',
    status:
      'One or more devices are faulted in response to persistent errors. Sufficient replicas exist for the pool to continue functioning in a degraded state.',
    action: "Replace the faulted device, or use 'zpool clear' to mark the device repaired.",
  },
  '/nodes/pve01/storage': [
    { storage: 'local-zfs', type: 'zfspool', total: 1.8 * TB, used: 0.6 * TB, active: 1, enabled: 1 },
    { storage: 'tank', type: 'zfspool', total: 15.5 * TB, used: 9.1 * TB, active: 1, enabled: 1 },
    { storage: 'nfs-iso', type: 'nfs', total: 4 * TB, used: 3.5 * TB, active: 1, enabled: 1, shared: 1 },
    { storage: 'pbs-milano', type: 'pbs', total: 40 * TB, used: 36.9 * TB, active: 1, enabled: 1, shared: 1 },
  ],
});

const milanoPve02 = () => ({
  ...milanoCluster(),
  '/nodes/pve02/disks/list': [
    pveDisk('/dev/nvme0n1', 'Intel D7-P5520 3.84TB', 'PHAX1234005', 3.84 * TB, 'nvme', 'PASSED', 88),
    pveDisk('/dev/nvme1n1', 'Intel D7-P5520 3.84TB', 'PHAX1234006', 3.84 * TB, 'nvme', 'PASSED', 17),
    pveDisk('/dev/sda', 'PERC H730P Mini', '', 446 * GB, 'unknown', 'UNKNOWN', 'N/A', 'LVM'),
  ],
  '/nodes/pve02/disks/zfs': [
    { name: 'rpool', health: 'ONLINE', size: 3.8 * TB, alloc: 2.1 * TB, free: 1.7 * TB, frag: 14, dedup: 1 },
  ],
  '/nodes/pve02/disks/zfs/rpool': zfsDetail('mirror-0', 'ONLINE', [
    leaf('nvme-INTEL_PHAX1234005-part3'),
    leaf('nvme-INTEL_PHAX1234006-part3'),
  ]),
  '/nodes/pve02/storage': [
    { storage: 'local-zfs', type: 'zfspool', total: 3.7 * TB, used: 2.1 * TB, active: 1, enabled: 1 },
    { storage: 'nfs-iso', type: 'nfs', total: 4 * TB, used: 3.5 * TB, active: 1, enabled: 1, shared: 1 },
  ],
});

/* ---------------- Sede Roma: nodo singolo con RAID software ---------------- */

const romaLab = () => ({
  '/version': { version: '8.3.2', release: '8.3' },
  '/nodes': [
    {
      node: 'pve-roma',
      status: 'online',
      cpu: jitter(0.08),
      maxcpu: 12,
      mem: 21 * GB,
      maxmem: 64 * GB,
      uptime: 1_209_600,
    },
  ],
  '/cluster/resources': [
    ...Array.from({ length: 8 }, (_, i) => ({ type: 'qemu', status: i < 5 ? 'running' : 'stopped' })),
    ...Array.from({ length: 6 }, () => ({ type: 'lxc', status: 'running' })),
  ],
  '/cluster/tasks': [],
  '/nodes/pve-roma/disks/list': [
    pveDisk('/dev/nvme0n1', 'WD Red SN700 1TB', '22123A801234', 1 * TB, 'nvme', 'PASSED', 97),
    pveDisk('/dev/sda', 'WD Red Plus 8TB', 'VGH1ABCD', 8 * TB, 'hdd'),
    pveDisk('/dev/sdb', 'WD Red Plus 8TB', 'VGH1ABCE', 8 * TB, 'hdd'),
    pveDisk('/dev/sdc', 'WD Red Plus 8TB', 'VGH1ABCF', 8 * TB, 'hdd'),
    pveDisk('/dev/sdd', 'Samsung 870 EVO 500GB', 'S6PXNM0T1234', 500 * GB, 'ssd', 'PASSED', 92, 'mdraid'),
    pveDisk('/dev/sde', 'Samsung 870 EVO 500GB', 'S6PXNM0T1235', 500 * GB, 'ssd', 'PASSED', 93, 'mdraid'),
  ],
  '/nodes/pve-roma/disks/zfs': [
    { name: 'data', health: 'ONLINE', size: 21.8 * TB, alloc: 7.4 * TB, free: 14.4 * TB, frag: 3, dedup: 1 },
  ],
  '/nodes/pve-roma/disks/zfs/data': zfsDetail(
    'raidz1-0',
    'ONLINE',
    ['VGH1ABCD', 'VGH1ABCE', 'VGH1ABCF'].map((s) => leaf(`ata-WDC_WD80EFZZ_${s}`)),
  ),
  '/nodes/pve-roma/storage': [
    { storage: 'local', type: 'dir', total: 94 * GB, used: 18 * GB, active: 1, enabled: 1 },
    { storage: 'data', type: 'zfspool', total: 14.3 * TB, used: 4.9 * TB, active: 1, enabled: 1 },
  ],
});

/* ---------------- Backup Milano: Proxmox Backup Server ---------------- */

const SERIALS = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'];
const pbsMilano = () => ({
  '/version': { version: '3.3', release: '2' },
  '/nodes/localhost/status': {
    cpu: jitter(0.12),
    memory: { total: 64 * GB, used: 22 * GB },
    uptime: 5_184_000,
    cpuinfo: { cpus: 16 },
  },
  '/nodes/localhost/disks/list': [
    ...SERIALS.map((s, i) => ({
      name: `sd${'abcdef'[i]}`,
      devpath: `/dev/sd${'abcdef'[i]}`,
      model: 'Toshiba MG09 18TB',
      serial: `X2K0${s}FV`,
      size: 18 * TB,
      'disk-type': 'hdd',
      status: 'passed',
      used: 'ZFS',
    })),
    {
      name: 'nvme0n1',
      devpath: '/dev/nvme0n1',
      model: 'Micron 7450 PRO 960GB',
      serial: '2241E6A1B2C3',
      size: 960 * GB,
      'disk-type': 'nvme',
      status: 'passed',
      wearout: 91,
      used: 'ZFS',
    },
  ],
  '/nodes/localhost/disks/zfs': [
    { name: 'backup', health: 'ONLINE', size: 98 * TB, alloc: 88.6 * TB, free: 9.4 * TB, frag: 31, dedup: 1 },
  ],
  '/nodes/localhost/disks/zfs/backup': zfsDetail(
    'raidz2-0',
    'ONLINE',
    SERIALS.map((s) => leaf(`ata-TOSHIBA_MG09ACA18TE_X2K0${s}FV`, 'ONLINE', s === 'A4' ? { cksum: 2 } : {})),
  ),
  '/status/datastore-usage': [
    {
      store: 'main',
      total: 40 * TB,
      used: 36.9 * TB,
      avail: 3.1 * TB,
      'estimated-full-date': now() + 21 * 86400,
    },
    { store: 'offsite-sync', total: 20 * TB, used: 8.2 * TB, avail: 11.8 * TB },
  ],
  '/nodes/localhost/tasks': [
    {
      worker_type: 'verificationjob',
      worker_id: 'main:v-weekly',
      user: 'root@pam',
      status: 'verification failed - please check the log for details',
      starttime: now() - 3 * 3600,
      endtime: now() - 2 * 3600,
    },
  ],
});

/* ---------------- Costruzione dei report testuali (come li invia l'agent) ---------------- */

function reportText({ host, product, api, extra = {} }) {
  let out = `===PP:meta===\nagent_version=${AGENT_VERSION}\nhostname=${host}\nproduct=${product}\n${product}=${product === 'pve' ? 'pve-manager/8.3.2' : 'proxmox-backup-server 3.3.2'}\n`;
  for (const [p, data] of Object.entries(api)) out += `===PP:api ${p}===\n${JSON.stringify(data)}\n`;
  for (const [k, v] of Object.entries(extra)) out += `===PP:${k}===\n${v}\n`;
  return out;
}

const SITES = [
  {
    name: 'Sede Milano',
    reports: () => [
      { host: 'pve01', product: 'pve', api: milanoPve01() },
      {
        host: 'pve02',
        product: 'pve',
        api: milanoPve02(),
        extra: {
          lspci:
            '02:00.0 RAID bus controller [0104]: Broadcom / LSI MegaRAID SAS-3 3108 [Invader] [1000:005d]',
          storcli_ctrl: hw.storcliCtrl,
          storcli_pd: hw.storcliPd,
          tools: 'perccli64',
        },
      },
    ],
  },
  {
    name: 'Sede Roma',
    reports: () => [{ host: 'pve-roma', product: 'pve', api: romaLab(), extra: { mdstat: hw.mdstatOk } }],
  },
  {
    name: 'Backup Milano',
    type: 'pbs',
    reports: () => [
      {
        host: 'pbs-milano',
        product: 'pbs',
        api: pbsMilano(),
        extra: {
          lspci:
            '03:00.0 RAID bus controller [0104]: Hewlett-Packard Company Smart Array Gen9 Controllers [103c:3239]',
          ssacli_status: hw.ssacliStatus,
          ssacli_config: hw.ssacliConfig,
          tools: 'ssacli',
        },
      },
    ],
  },
  // sede senza connessione da 40 minuti
  {
    name: 'Sede Napoli',
    reports: () => [{ host: 'pve-napoli', product: 'pve', api: romaLab() }],
    offlineSinceMin: 40,
  },
];

function seed() {
  if (listServers().length) return;
  for (const site of SITES)
    createServer({ mode: 'agent', type: site.type || 'pve', name: site.name, enabled: true });
}

function sendAll() {
  const servers = listServers();
  for (const site of SITES) {
    const server = servers.find((s) => s.name === site.name);
    if (!server) continue;
    for (const r of site.reports()) {
      const at = site.offlineSinceMin ? new Date(Date.now() - site.offlineSinceMin * 60 * 1000) : new Date();
      storeReport(server.id, parseAgentReport(reportText(r)), at);
    }
    pollOne(server.id);
  }
}

export function start() {
  seed();
  setTimeout(sendAll, 500);
  setInterval(sendAll, 60 * 1000).unref();
}
