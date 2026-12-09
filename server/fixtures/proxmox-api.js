/** Risposte di esempio delle API Proxmox (stesso formato di pvesh / proxmox-backup-debug). */

export const PVE_API = {
  '/version': { version: '8.3.2', release: '8.3' },
  '/cluster/status': [
    { type: 'cluster', name: 'lab', quorate: 1, nodes: 2 },
    { type: 'node', name: 'pve1', local: 1, online: 1 },
    { type: 'node', name: 'pve2', local: 0, online: 0 },
  ],
  '/nodes': [
    { node: 'pve1', status: 'online', cpu: 0.1, maxcpu: 8, mem: 1, maxmem: 2, uptime: 100 },
    { node: 'pve2', status: 'offline' },
  ],
  '/cluster/resources': [
    { type: 'qemu', status: 'running' },
    { type: 'lxc', status: 'stopped' },
  ],
  '/cluster/tasks': [],
  '/nodes/pve1/disks/list': [
    {
      devpath: '/dev/sda',
      health: 'PASSED',
      model: 'Disk A',
      serial: 'A1',
      size: 1000,
      type: 'hdd',
      wearout: 'N/A',
    },
    {
      devpath: '/dev/sdb',
      health: 'FAILED',
      model: 'Disk B',
      serial: 'B1',
      size: 1000,
      type: 'hdd',
      wearout: 'N/A',
    },
  ],
  '/nodes/pve1/disks/zfs': [
    { name: 'tank', health: 'DEGRADED', size: 1000, alloc: 100, free: 900, frag: 1, dedup: 1 },
  ],
  '/nodes/pve1/disks/zfs/tank': {
    name: 'tank',
    state: 'DEGRADED',
    errors: 'No known data errors',
    children: [
      {
        name: 'mirror-0',
        state: 'DEGRADED',
        read: 0,
        write: 0,
        cksum: 0,
        children: [
          { name: 'sda', state: 'ONLINE', read: 0, write: 0, cksum: 0, leaf: 1 },
          { name: 'sdb', state: 'FAULTED', read: 0, write: 5, cksum: 0, leaf: 1, msg: 'too many errors' },
        ],
      },
    ],
  },
  '/nodes/pve1/storage': [{ storage: 'local', type: 'dir', total: 100, used: 10, active: 1, enabled: 1 }],
};

export const PBS_API = {
  '/version': { version: '3.3', release: '2' },
  '/nodes/localhost/status': { cpu: 0.05, memory: { total: 10, used: 5 }, uptime: 50, cpuinfo: { cpus: 4 } },
  '/nodes/localhost/disks/list': [
    { name: 'sda', devpath: '/dev/sda', status: 'passed', 'disk-type': 'hdd', size: 10, serial: 'P1' },
  ],
  '/status/datastore-usage': [{ store: 'main', total: 100, used: 50, avail: 50 }],
  '/nodes/localhost/tasks': [
    {
      worker_type: 'verificationjob',
      worker_id: 'main:v1',
      status: 'verification failed',
      starttime: 1,
      endtime: 2,
    },
  ],
};
