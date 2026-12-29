/**
 * Modalità demo (DEMO_MODE=1): quattro sedi simulate che inviano report come veri agent.
 * I report passano dallo stesso parser e dagli stessi collector usati in produzione.
 * Nessuna connessione verso l'esterno.
 */
import fs from 'node:fs';
import { parseAgentReport, AGENT_VERSION } from '../agent/report.js';
import { AGENT_SCRIPT } from '../agent/scripts.js';
import { SIGN_NAMESPACE } from '../core/agent-updates.js';
import { demoSigner } from './signing.js';
import { samplesFrom } from '../core/metrics.js';
import { log } from '../lib/log.js';
import * as hw from '../fixtures/hwraid.js';

const GB = 1024 ** 3;
const TB = 1024 ** 4;
const now = () => Math.floor(Date.now() / 1000);
const jitter = (v, p = 0.08) => Math.max(0, Math.min(1, v + (Math.random() - 0.5) * p));

const VM_STORE = { content: 'images,rootdir', active: 1, enabled: 1 };
const ISO_STORE = { content: 'iso,vztmpl', active: 1, enabled: 1 };
const BACKUP_STORE = { content: 'backup', active: 1, enabled: 1 };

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

/* ---------------- VM/CT e backup ---------------- */

const NAMES = [
  'web',
  'db',
  'mail',
  'erp',
  'files',
  'vpn',
  'dc',
  'print',
  'crm',
  'git',
  'wiki',
  'proxy',
  'mon',
];
/** `n` macchine dal vmid `first`, distribuite sui nodi, le ultime `stopped` spente. */
const guests = (type, first, n, nodes, stopped = 0) =>
  Array.from({ length: n }, (_, i) => {
    const running = i < n - stopped;
    const isVm = type === 'qemu';
    const maxcpu = isVm ? [2, 4, 8, 4][i % 4] : [1, 2, 2, 4][i % 4];
    const maxmem = (isVm ? [4, 8, 16, 8][i % 4] : [1, 2, 4, 2][i % 4]) * GB;
    const maxdisk = (isVm ? [40, 80, 200, 120][i % 4] : [8, 16, 32, 20][i % 4]) * GB;
    return {
      type,
      vmid: first + i,
      name: `${NAMES[i % NAMES.length]}${String(Math.floor(i / NAMES.length) + 1).padStart(2, '0')}`,
      node: nodes[i % nodes.length],
      status: running ? 'running' : 'stopped',
      maxcpu,
      cpu: running ? Number((0.05 + ((i * 7) % 55) / 100).toFixed(2)) : 0,
      maxmem,
      mem: running ? Math.round(maxmem * (0.35 + ((i * 11) % 45) / 100)) : 0,
      maxdisk,
      disk: Math.round(maxdisk * (0.25 + ((i * 9) % 50) / 100)),
      uptime: running ? (3 + (i % 28)) * 86400 : 0,
    };
  });
/** Ultimo backup di ogni macchina: stanotte, salvo le eccezioni { vmid: ore fa } (null = nessuno). */
const backupsOf = (resources, exceptions = {}) =>
  resources
    .filter((g) => exceptions[g.vmid] !== null)
    .map((g) => ({ vmid: g.vmid, ctime: now() - (exceptions[g.vmid] ?? 3 + (g.vmid % 5)) * 3600 }));

/* ---------------- Sede Milano: cluster PVE a 3 nodi ---------------- */

const MILANO_GUESTS = [
  ...guests('qemu', 100, 27, ['pve01', 'pve02', 'pve03'], 4),
  ...guests('lxc', 200, 12, ['pve01', 'pve02'], 1),
];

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
  '/cluster/resources': MILANO_GUESTS,
  // la VM 126 è stata creata ma non aggiunta al job di backup
  '/cluster/backup-info/not-backed-up': [{ vmid: 126, type: 'qemu' }],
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
  '/nodes/pve01/certificates/info': [
    {
      filename: 'pve-ssl.pem',
      subject: '/OU=PVE Cluster Node/O=Proxmox Virtual Environment/CN=pve01.milano.lan',
      issuer: '/CN=Proxmox Virtual Environment/OU=milano',
      notbefore: now() - 180 * 86400,
      notafter: now() + 550 * 86400,
      fingerprint:
        '11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:01',
    },
    {
      filename: 'pveproxy-ssl.pem',
      subject: '/CN=pve01.milano.azienda.it',
      issuer: "/C=US/O=Let's Encrypt/CN=R11",
      notbefore: now() - 72 * 86400,
      notafter: now() + 18 * 86400 + 3600,
      san: ['pve01.milano.azienda.it'],
      fingerprint:
        'A4:7F:12:9C:8B:41:0E:5D:33:2A:19:F0:6C:E8:44:91:7B:D2:5E:30:8A:1F:4C:62:9D:0B:E3:77:51:2C:8F:14',
    },
  ],
  '/nodes/pve01/apt/update': [
    { Package: 'pve-manager', OldVersion: '8.3.2', Version: '8.3.4', Origin: 'Proxmox' },
    { Package: 'proxmox-kernel-6.8', OldVersion: '6.8.12-4', Version: '6.8.12-8', Origin: 'Proxmox' },
    { Package: 'openssl', OldVersion: '3.0.15-1', Version: '3.0.16-1', Origin: 'Debian-Security' },
    { Package: 'libssl3', OldVersion: '3.0.15-1', Version: '3.0.16-1', Origin: 'Debian-Security' },
    { Package: 'qemu-server', OldVersion: '8.3.1', Version: '8.3.3', Origin: 'Proxmox' },
  ],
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
    { ...VM_STORE, storage: 'local-zfs', type: 'zfspool', total: 1.8 * TB, used: 0.6 * TB },
    { ...VM_STORE, storage: 'tank', type: 'zfspool', total: 15.5 * TB, used: 9.1 * TB },
    { ...ISO_STORE, storage: 'nfs-iso', type: 'nfs', total: 4 * TB, used: 3.5 * TB, shared: 1 },
    { ...BACKUP_STORE, storage: 'pbs-milano', type: 'pbs', total: 40 * TB, used: 36.9 * TB, shared: 1 },
  ],
  // backup del job notturno; la VM 114 fallisce da 3 giorni, la CT 205 da 9
  '/nodes/pve01/storage/pbs-milano/content': backupsOf(MILANO_GUESTS, { 114: 75, 205: 220, 126: null }),
});

const milanoPve02 = () => ({
  ...milanoCluster(),
  '/nodes/pve02/certificates/info': [
    {
      filename: 'pveproxy-ssl.pem',
      subject: '/CN=pve02.milano.azienda.it',
      issuer: "/C=US/O=Let's Encrypt/CN=R11",
      notbefore: now() - 22 * 86400,
      notafter: now() + 68 * 86400 + 3600,
      san: ['pve02.milano.azienda.it'],
      fingerprint:
        'B8:19:4E:7A:02:5C:9F:3D:61:4B:88:E0:15:A9:73:2F:C4:06:9B:5E:21:8D:3A:70:F5:12:49:6E:C0:38:7D:A2',
    },
  ],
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
    { ...VM_STORE, storage: 'local-zfs', type: 'zfspool', total: 3.7 * TB, used: 2.1 * TB },
    { ...ISO_STORE, storage: 'nfs-iso', type: 'nfs', total: 4 * TB, used: 3.5 * TB, shared: 1 },
    { ...BACKUP_STORE, storage: 'pbs-milano', type: 'pbs', total: 40 * TB, used: 36.9 * TB, shared: 1 },
  ],
});

/* ---------------- Sede Roma: nodo singolo con RAID software ---------------- */

const ROMA_GUESTS = [...guests('qemu', 100, 8, ['pve-roma'], 3), ...guests('lxc', 200, 6, ['pve-roma'])];

const romaLab = () => ({
  '/version': { version: '8.3.2', release: '8.3' },
  '/nodes/pve-roma/certificates/info': [
    {
      filename: 'pve-ssl.pem',
      subject: '/OU=PVE Cluster Node/O=Proxmox Virtual Environment/CN=pve-roma.lan',
      issuer: '/CN=Proxmox Virtual Environment/OU=roma',
      notbefore: now() - 120 * 86400,
      notafter: now() + 245 * 86400 + 3600,
      san: ['127.0.0.1', 'pve-roma', 'pve-roma.lan'],
      fingerprint:
        '5D:8A:31:C4:90:E2:47:1B:6F:03:AA:58:2E:79:14:BD:8C:60:42:F1:95:3D:7A:0E:B6:21:84:C9:53:1F:68:E0',
    },
  ],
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
  '/cluster/resources': ROMA_GUESTS,
  '/cluster/backup-info/not-backed-up': [],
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
    { ...ISO_STORE, storage: 'local', type: 'dir', total: 94 * GB, used: 18 * GB, content: 'iso,vztmpl' },
    { ...VM_STORE, storage: 'data', type: 'zfspool', total: 14.3 * TB, used: 4.9 * TB },
    { ...BACKUP_STORE, storage: 'usb-backup', type: 'dir', total: 8 * TB, used: 3.1 * TB },
  ],
  '/nodes/pve-roma/storage/usb-backup/content': backupsOf(ROMA_GUESTS),
});

/* ---------------- Backup Milano: Proxmox Backup Server ---------------- */

const SERIALS = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'];
const pbsMilano = () => ({
  '/version': { version: '3.3', release: '2' },
  '/nodes/localhost/certificates/info': [
    {
      filename: 'proxy.pem',
      subject: '/OU=PVE Cluster Node/O=Proxmox Backup Server/CN=pbs-milano.lan',
      issuer: '/OU=PVE Cluster Node/O=Proxmox Backup Server/CN=pbs-milano.lan',
      notbefore: now() - 725 * 86400,
      notafter: now() + 5 * 86400 + 3600,
      san: ['pbs-milano.lan', '10.10.0.20'],
      fingerprint:
        'E9:42:7C:10:A5:3B:8F:64:1D:C2:90:58:7E:04:B3:6A:2F:81:D5:49:0C:73:E6:18:5A:92:3F:B0:64:1E:8D:C7',
    },
  ],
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
  '/admin/datastore/main/groups': MILANO_GUESTS.map((g) => ({
    'backup-type': g.type === 'qemu' ? 'vm' : 'ct',
    'backup-id': String(g.vmid),
    'last-backup': now() - (3 + (g.vmid % 5)) * 3600,
    'backup-count': 30,
  })),
  // la sincronizzazione verso il datastore remoto è ferma da 4 giorni
  '/admin/datastore/offsite-sync/groups': MILANO_GUESTS.slice(0, 10).map((g) => ({
    'backup-type': g.type === 'qemu' ? 'vm' : 'ct',
    'backup-id': String(g.vmid),
    'last-backup': now() - 4 * 86400 - g.vmid * 60,
    'backup-count': 12,
  })),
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
  '/nodes/localhost/tasks-recent': [
    {
      worker_type: 'garbage_collection',
      worker_id: 'main',
      status: 'OK',
      starttime: now() - 18 * 3600,
      endtime: now() - 17 * 3600,
    },
    {
      worker_type: 'verificationjob',
      worker_id: 'main:v-daily',
      status: 'OK',
      starttime: now() - 28 * 3600,
      endtime: now() - 27 * 3600,
    },
    {
      worker_type: 'syncjob',
      worker_id: 'offsite-sync:s-remote',
      status: 'OK',
      starttime: now() - 4 * 86400,
      endtime: now() - 4 * 86400 + 1800,
    },
  ],
  '/admin/datastore/main/status': {
    'gc-status': {
      'deduplication-factor': 12.6,
      'disk-bytes': 36.9 * TB,
      'index-data-bytes': 464.9 * TB,
      'removed-bytes': 1.2 * TB,
    },
  },
  '/admin/datastore/offsite-sync/status': {
    'gc-status': {
      'deduplication-factor': 9.4,
      'disk-bytes': 8.2 * TB,
      'index-data-bytes': 77.1 * TB,
      'removed-bytes': 0.3 * TB,
    },
  },
});

/* ---------------- Backup Roma: piccolo Backup Server senza problemi ---------------- */

const pbsRoma = () => ({
  '/version': { version: '3.3', release: '2' },
  '/nodes/localhost/certificates/info': [
    {
      filename: 'proxy.pem',
      subject: '/CN=pbs-roma.azienda.it',
      issuer: "/C=US/O=Let's Encrypt/CN=E6",
      notbefore: now() - 15 * 86400,
      notafter: now() + 75 * 86400 + 3600,
      san: ['pbs-roma.azienda.it'],
      fingerprint:
        '3A:91:0F:E4:72:5B:8C:16:D0:4E:29:A7:63:F8:15:C2:94:0B:5D:38:7E:A1:46:B9:02:8F:C5:31:6A:E7:20:4D',
    },
  ],
  '/nodes/localhost/status': {
    cpu: jitter(0.05),
    memory: { total: 32 * GB, used: 9 * GB },
    uptime: 2_592_000,
    cpuinfo: { cpus: 8 },
  },
  '/nodes/localhost/disks/list': ['B1', 'B2'].map((s, i) => ({
    name: `sd${'ab'[i]}`,
    devpath: `/dev/sd${'ab'[i]}`,
    model: 'Seagate IronWolf Pro 12TB',
    serial: `ZL2R${s}7Q`,
    size: 12 * TB,
    'disk-type': 'hdd',
    status: 'passed',
    used: 'ZFS',
  })),
  '/nodes/localhost/disks/zfs': [
    { name: 'store', health: 'ONLINE', size: 12 * TB, alloc: 5.2 * TB, free: 6.8 * TB, frag: 6, dedup: 1 },
  ],
  '/nodes/localhost/disks/zfs/store': zfsDetail('mirror-0', 'ONLINE', [
    leaf('ata-ST12000NE0008_ZL2RB17Q'),
    leaf('ata-ST12000NE0008_ZL2RB27Q'),
  ]),
  '/status/datastore-usage': [{ store: 'roma', total: 11.5 * TB, used: 5.1 * TB, avail: 6.4 * TB }],
  '/admin/datastore/roma/groups': ROMA_GUESTS.map((g) => ({
    'backup-type': g.type === 'qemu' ? 'vm' : 'ct',
    'backup-id': String(g.vmid),
    'last-backup': now() - (5 + (g.vmid % 4)) * 3600,
    'backup-count': 14,
  })),
  '/nodes/localhost/tasks': [],
  '/nodes/localhost/tasks-recent': [
    {
      worker_type: 'garbage_collection',
      worker_id: 'roma',
      status: 'OK',
      starttime: now() - 12 * 3600,
      endtime: now() - 11 * 3600,
    },
    {
      worker_type: 'verificationjob',
      worker_id: 'roma:v-weekly',
      status: 'OK',
      starttime: now() - 24 * 3600,
      endtime: now() - 23 * 3600,
    },
  ],
  '/admin/datastore/roma/status': {
    'gc-status': {
      'deduplication-factor': 8.4,
      'disk-bytes': 5.1 * TB,
      'index-data-bytes': 42.8 * TB,
      'removed-bytes': 0.18 * TB,
    },
  },
});

/* ---------------- Costruzione dei report testuali (come li invia l'agent) ---------------- */

/** Chiave con cui i nodi simulati accettano gli aggiornamenti dal pannello (creata a ogni avvio). */
const signer = demoSigner();

function reportText({
  host,
  product,
  api,
  extra = {},
  metaExtra = {},
  agentVersion = AGENT_VERSION,
  remoteUpdate = true,
}) {
  let out = `===PP:meta===\nagent_version=${agentVersion}\n${remoteUpdate ? `update_key=${signer.key}\n` : ''}hostname=${host}\nproduct=${product}\nkernel=6.8.12-4-pve\n${product}=${product === 'pve' ? 'pve-manager/8.3.2' : 'proxmox-backup-server 3.3.2'}\n`;
  for (const [k, v] of Object.entries(metaExtra)) out += `${k}=${v}\n`;
  for (const [p, data] of Object.entries(api)) out += `===PP:api ${p}===\n${JSON.stringify(data)}\n`;
  for (const [k, v] of Object.entries(extra)) out += `===PP:${k}===\n${v}\n`;
  return out;
}

/** Server simulati, raggruppati per sede. */
const SERVERS = [
  {
    site: 'Milano',
    name: 'Cluster produzione',
    tags: ['produzione', 'critico'],
    guiUrl: 'https://pve01.milano.azienda.it:8006',
    bmcUrl: 'https://idrac-pve01.milano.lan',
    notes: 'Rack A2 · Referente sede: Marco (int. 204) · Linea fibra primaria + backup 5G',
    reports: () => [
      {
        host: 'pve01',
        product: 'pve',
        api: milanoPve01(),
        metaExtra: { kernel_latest: '6.8.12-8-pve', reboot_required: '1' },
        extra: {
          agent_perf: 'run_ms=310\nload1=0.62\nload_shed=0\nisolated=1',
          core_services:
            'svc|pveproxy|active\nsvc|pvedaemon|active\nsvc|pvestatd|active\nsvc|corosync|active',
          lvm_thin: 'thin|pve|data|107374182400|42.5|14.2',
          oom_status: 'oom_kill=0',
          disk_smart: JSON.stringify([
            { dev: '/dev/nvme0n1', temp: 38, mediaErrors: 0 },
            { dev: '/dev/nvme1n1', temp: 39, mediaErrors: 0 },
            { dev: '/dev/sda', temp: 33, reallocated: 0, pending: 0, uncorrectable: 0 },
            { dev: '/dev/sdb', temp: 47, reallocated: 18, pending: 4, uncorrectable: 2 },
          ]),
          ups: 'driver=nut\nups.model: APC Smart-UPS 1500\nups.status: OL\nbattery.charge: 100\nups.load: 34\nbattery.runtime: 2520',
          hw_passport: 'vendor=Dell Inc.\nmodel=PowerEdge R750\nserial=7X9K2M3\nbios=1.14.2',
          net_status:
            'nic|eno1|up|10000\nnic|eno2|up|10000\nnic|eno3|up|1000\nbond|bond0|IEEE 802.3ad Dynamic link aggregation|2/2|',
          ntp_status: 'source=chrony\nsynced=yes\noffset_sec=0.0004',
        },
      },
      {
        host: 'pve02',
        product: 'pve',
        api: milanoPve02(),
        extra: {
          agent_perf: 'run_ms=390\nload1=1.18\nload_shed=0\nisolated=1',
          core_services:
            'svc|pveproxy|active\nsvc|pvedaemon|active\nsvc|pvestatd|active\nsvc|corosync|active',
          oom_status: 'oom_kill=0',
          disk_smart: JSON.stringify([
            { dev: '/dev/nvme0n1', temp: 41, mediaErrors: 0 },
            { dev: '/dev/nvme1n1', temp: 44, mediaErrors: 0 },
          ]),
          hw_passport: 'vendor=Dell Inc.\nmodel=PowerEdge R740xd\nserial=4H2P9Q1\nbios=2.21.0',
          net_status:
            'nic|eno1|up|10000\nnic|eno2|down|\nbond|bond0|IEEE 802.3ad Dynamic link aggregation|1/2|eno2',
          ntp_status: 'source=chrony\nsynced=yes\noffset_sec=0.0009',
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
    site: 'Roma',
    name: 'PVE laboratorio',
    tags: ['lab', 'test'],
    guiUrl: 'https://pve-roma.lan:8006',
    bmcUrl: 'https://ipmi-roma.lan',
    notes: 'Sala tecnica piano 1 · UPS Eaton dedicato',
    // agent rimasto alla versione precedente: nella pagina Agent risulta da aggiornare
    reports: () => [
      {
        host: 'pve-roma',
        product: 'pve',
        api: romaLab(),
        extra: {
          agent_perf: 'run_ms=265\nload1=0.24\nload_shed=0\nisolated=1',
          core_services: 'svc|pveproxy|active\nsvc|pvedaemon|active\nsvc|pvestatd|active',
          oom_status: 'oom_kill=0',
          mdstat: hw.mdstatOk,
          hw_passport: 'vendor=Supermicro\nmodel=SYS-510T-MR\nserial=SM2409812\nbios=3.2',
          net_status: 'nic|enp3s0|up|1000\nnic|enp4s0|up|1000\nbond|bond0|802.3ad|2/2|',
          ntp_status: 'source=chrony\nsynced=yes\noffset_sec=0.0002',
          ups: 'driver=nut\nups.model: Eaton 5PX 1500i\nups.status: OL\nbattery.charge: 100\nups.load: 18\nbattery.runtime: 3900',
          disk_smart: JSON.stringify([
            { dev: '/dev/nvme0n1', temp: 37, mediaErrors: 0 },
            { dev: '/dev/sda', temp: 32, reallocated: 0, pending: 0, uncorrectable: 0 },
            { dev: '/dev/sdb', temp: 33, reallocated: 0, pending: 0, uncorrectable: 0 },
            { dev: '/dev/sdc', temp: 32, reallocated: 0, pending: 0, uncorrectable: 0 },
            { dev: '/dev/sdd', temp: 30, reallocated: 0, pending: 0, uncorrectable: 0 },
            { dev: '/dev/sde', temp: 31, reallocated: 0, pending: 0, uncorrectable: 0 },
          ]),
        },
        agentVersion: AGENT_VERSION - 1,
      },
    ],
  },
  {
    site: 'Roma',
    name: 'Backup',
    type: 'pbs',
    tags: ['backup'],
    // su questo server l'aggiornamento dal pannello non è stato attivato: resta manuale
    reports: () => [
      {
        host: 'pbs-roma',
        product: 'pbs',
        api: pbsRoma(),
        remoteUpdate: false,
        extra: {
          agent_perf: 'run_ms=240\nload1=0.14\nload_shed=0\nisolated=1',
          core_services: 'svc|proxmox-backup-proxy|active\nsvc|proxmox-backup|active',
          oom_status: 'oom_kill=0',
        },
      },
    ],
  },
  {
    site: 'Milano',
    name: 'Backup',
    type: 'pbs',
    tags: ['produzione', 'backup'],
    guiUrl: 'https://pbs-milano.lan:8007',
    bmcUrl: 'https://ilo-pbs-milano.lan',
    reports: () => [
      {
        host: 'pbs-milano',
        product: 'pbs',
        api: pbsMilano(),
        extra: {
          agent_perf: 'run_ms=345\nload1=0.41\nload_shed=0\nisolated=1',
          core_services: 'svc|proxmox-backup-proxy|active\nsvc|proxmox-backup|active',
          oom_status: 'oom_kill=0',
          hw_passport: 'vendor=HPE\nmodel=ProLiant DL380 Gen10\nserial=CZJ94201KL\nbios=U30 v2.94',
          net_status: 'nic|eno1|up|10000\nnic|eno2|up|10000\nbond|bond0|802.3ad|2/2|',
          ntp_status: 'source=chrony\nsynced=yes\noffset_sec=0.0005',
          lspci:
            '03:00.0 RAID bus controller [0104]: Hewlett-Packard Company Smart Array Gen9 Controllers [103c:3239]',
          ssacli_status: hw.ssacliStatus,
          ssacli_detail: hw.ssacliDetail,
          tools: 'ssacli',
        },
      },
    ],
  },
  // sede senza connessione da 40 minuti
  {
    site: 'Napoli',
    name: 'PVE',
    tags: ['filiale'],
    reports: () => [{ host: 'pve-napoli', product: 'pve', api: romaLab() }],
    offlineSinceMin: 40,
  },
];

function seed({ servers }) {
  if (servers.listServers().length) return;
  for (const d of SERVERS)
    servers.createServer({
      mode: 'agent',
      type: d.type || 'pve',
      site: d.site,
      name: d.name,
      guiUrl: d.guiUrl || '',
      bmcUrl: d.bmcUrl || '',
      notes: d.notes || '',
      tags: d.tags || [],
      enabled: true,
    });
}

/* ---------------- Storico simulato (ultimi 60 giorni) ---------------- */

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
/** Giorni al pieno per alcune serie, per mostrare le previsioni (le altre crescono piano o sono stabili). */
const FILL_DAYS = { 'st|pve02|local-zfs': 11, 'st|pve-roma|data': 26, 'st|pbs-milano|main': 21 };
const hash = (str) => [...str].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

function simulate(sample, at) {
  const ago = (Date.now() - at) / DAY;
  const h = hash(sample.key);
  const diurnal = Math.sin((at / DAY) * 2 * Math.PI + (h % 6));
  const wave = diurnal * 0.002 + Math.sin(h + at / (7 * DAY)) * 0.003;
  if (sample.kind === 'wear') {
    const perDay = (0.3 + (h % 5) * 0.25) / 30; // % al giorno
    return [Math.min(100, Math.round(sample.value[0] + perDay * ago))];
  }
  if (sample.kind === 'cpu') {
    const base = sample.value[0];
    const delta = diurnal * 9 + Math.sin(at / (3 * HOUR) + h) * 5;
    return [Math.max(2, Math.min(98, Math.round(base + delta)))];
  }
  if (sample.kind === 'ram') {
    const base = sample.value[0];
    const delta = diurnal * 4 + Math.sin(at / (12 * HOUR) + h) * 3;
    return [Math.max(8, Math.min(98, Math.round(base + delta)))];
  }
  if (sample.kind === 'temp') {
    const base = sample.value[0];
    const drift = base >= 50 ? -0.35 * ago : 0; // disco caldo mostra rialzo progressivo nel periodo
    const delta = diurnal * 2.5 + drift;
    return [Math.max(24, Math.min(78, Math.round(base + delta)))];
  }
  const [used, total] = sample.value;
  const fill = FILL_DAYS[sample.key];
  const perDay = fill ? (total - used) / fill : total * [0, 0.0005, 0.001, 0.002][h % 4];
  return [Math.max(0, used - perDay * ago + total * wave), total];
}

/** Al primo avvio della demo: 60 giorni di storico coerenti con i valori attuali. */
function seedHistory(metrics, serverId, snap) {
  if (!snap?.reachable || metrics.getMetrics(serverId).some((s) => s.points.length > 1)) return;
  const nowH = Math.floor(Date.now() / HOUR) * HOUR;
  for (const sample of samplesFrom(snap)) {
    const daily = [];
    for (let d = 60; d > 14; d--) daily.push([nowH - d * DAY, ...simulate(sample, nowH - d * DAY)]);
    const hourly = [];
    for (let h = 14 * 24; h >= 1; h--) hourly.push([nowH - h * HOUR, ...simulate(sample, nowH - h * HOUR)]);
    metrics.setSeries(serverId, sample.key, {
      kind: sample.kind,
      label: sample.label,
      name: sample.name,
      node: sample.node,
      hourly,
      daily,
    });
  }
}

/** Al primo avvio della demo: 30 giorni di SLA realistici, Audit Log e 1 finestra ricorrente di esempio. */
function seedDemoPowerPack({ servers, sla, audit, maintenance }) {
  const list = servers.listServers();
  const nowMs = Date.now();
  const dayStr = (ago) => new Date(nowMs - ago * DAY).toISOString().slice(0, 10);

  if (sla) {
    for (const s of list) {
      if (sla.summary(s.id).uptime30d !== null) continue;
      const days = {};
      for (let i = 29; i >= 0; i--) {
        const k = dayStr(i);
        if (s.site === 'Napoli') {
          days[k] =
            i === 0
              ? { ok: 120, deg: 0, off: 24 }
              : i === 9
                ? { ok: 260, deg: 18, off: 10 }
                : { ok: 288, deg: 0, off: 0 };
        } else if (s.site === 'Milano' && s.name === 'Cluster produzione') {
          days[k] =
            i <= 1
              ? { ok: 220, deg: 68, off: 0 }
              : i === 14
                ? { ok: 282, deg: 4, off: 2 }
                : { ok: 288, deg: 0, off: 0 };
        } else if (s.site === 'Milano' && s.name === 'Backup') {
          days[k] =
            i === 0
              ? { ok: 260, deg: 28, off: 0 }
              : i === 11
                ? { ok: 285, deg: 3, off: 0 }
                : { ok: 288, deg: 0, off: 0 };
        } else {
          days[k] = { ok: 288, deg: 0, off: 0 };
        }
      }
      sla.seed(s.id, days);
    }
  }

  if (audit && audit.list(1).length === 0) {
    audit.record({
      action: 'ip_whitelist_updated',
      detail: 'IP ufficio fisso autorizzato e configurato',
      ip: '192.168.1.10',
      severity: 'info',
    });
    audit.record({
      action: 'agent_signing_key_changed',
      detail: 'Firma crittografica Ed25519 attivata per aggiornamenti agent sicuri',
      ip: '192.168.1.10',
      severity: 'info',
    });
    audit.record({
      action: 'login_ok',
      detail: 'Accesso amministratore riuscito al pannello',
      ip: '127.0.0.1',
      severity: 'info',
    });
  }

  if (maintenance && maintenance.listSchedules().length === 0) {
    const pbsRomaSrv = list.find((s) => s.site === 'Roma' && s.name === 'Backup');
    if (pbsRomaSrv) {
      maintenance.addSchedule({
        label: 'Manutenzione notturna domenicale',
        scope: 'server',
        target: pbsRomaSrv.id,
        days: [0],
        from: '02:00',
        to: '04:00',
      });
    }
  }
}

/** Invia i report di tutte le sedi simulate; la prima volta crea anche lo storico e il radar dischi. */
function sendAll({ servers, reports, poller, metrics, diskRadar, alerts, sla, audit, maintenance }, first) {
  const list = servers.listServers();
  if (first) seedDemoPowerPack({ servers, sla, audit, maintenance });
  if (first && diskRadar) {
    // semina uno storico SMART crescente sul disco guasto di Milano (/dev/sdb) per mostrare il Radar predittivo
    const milano = list.find((s) => s.site === 'Milano' && s.name === 'Cluster produzione');
    if (milano) {
      const nowMs = Date.now();
      diskRadar.seedSerial(
        'ZR5A1B2D',
        { serverId: milano.id, node: 'pve01', slot: 'sdb', model: 'Seagate Exos X18 16TB' },
        [
          [nowMs - 5 * DAY, 4, 42, null],
          [nowMs - 3 * DAY, 10, 44, null],
          [nowMs - 1 * DAY, 18, 46, null],
        ],
      );
    }
    if (milano && alerts && !alerts.getHistory().some((e) => e.kind === 'disk_swapped')) {
      alerts.recordEvent({
        kind: 'disk_swapped',
        severity: 'info',
        category: 'disk',
        serverId: milano.id,
        server: 'Milano · Cluster produzione',
        node: 'pve01',
        at: new Date(Date.now() - 18 * HOUR).toISOString(),
        message: 'Disco sostituito su nodo pve01 (Slot 0:1): S/N ZR5A1A01 → ZR5A1B2C (Seagate Exos X18 16TB)',
      });
      alerts.recordEvent({
        kind: 'maintenance_end',
        severity: 'info',
        category: 'maintenance',
        serverId: milano.id,
        server: 'Milano · Cluster produzione',
        at: new Date(Date.now() - 17 * HOUR).toISOString(),
        message: 'Manutenzione terminata: sostituzione disco completata, notifiche riattivate',
      });
    }
  }
  for (const d of SERVERS) {
    const server = list.find((s) => s.site === d.site && s.name === d.name);
    if (!server) continue;
    for (const r of d.reports()) {
      const at = d.offlineSinceMin ? new Date(Date.now() - d.offlineSinceMin * 60 * 1000) : new Date();
      reports.storeReport(server.id, parseAgentReport(reportText(r)), at);
    }
    poller
      .pollOne(server.id)
      .then((snap) => first && seedHistory(metrics, server.id, snap))
      .catch((err) => log.error('[demo]', err.stack || err));
  }
}

export function start(services) {
  seed(services);
  // l'agent di questa versione risulta firmato: dalla pagina Agent si può chiedere l'aggiornamento
  services.agentUpdates.setKey(signer.key);
  services.agentUpdates.setSignature(signer.sign(fs.readFileSync(AGENT_SCRIPT), SIGN_NAMESPACE));
  setTimeout(() => sendAll(services, true), 500);
  setInterval(() => sendAll(services, false), 60 * 1000).unref();
}
