import { list, num, record, text } from '../lib/clean.js';
import { failedTasks, isErr, normalizeDisk, normalizeNodeCert, normalizePool, settle } from './normalize.js';
import { collectPbsBackups } from './backups.js';

/** Raccoglie lo stato di un Proxmox Backup Server (vedi collectPve per `api`). */
export async function collectPbs(server, { api, nodeName = server.name }) {
  const started = Date.now();
  const version = record(await api.get('/version'));
  const latencyMs = Date.now() - started;
  const node = 'localhost';
  const warnings = [];

  const [statusRaw, diskList, zfsList, usage, tasks, certInfo] = await Promise.all([
    settle(api.get(`/nodes/${node}/status`)),
    settle(api.get(`/nodes/${node}/disks/list`)),
    settle(api.get(`/nodes/${node}/disks/zfs`)),
    settle(api.get('/status/datastore-usage')),
    settle(api.get(`/nodes/${node}/tasks`, { errors: 'true', limit: '50' })),
    settle(api.get(`/nodes/${node}/certificates/info`)),
  ]);
  const cert = isErr(certInfo) ? null : normalizeNodeCert(nodeName, certInfo);
  const certs = cert ? [cert] : [];

  const status = isErr(statusRaw) ? {} : record(statusRaw);
  if (isErr(statusRaw)) warnings.push(`Stato nodo non disponibile (${statusRaw.__error})`);
  const nodes = [
    {
      name: nodeName,
      online: true,
      status: 'online',
      cpu: num(status.cpu),
      maxcpu: num(record(status.cpuinfo).cpus),
      mem: num(record(status.memory).used),
      maxmem: num(record(status.memory).total),
      uptime: num(status.uptime),
    },
  ];

  if (isErr(diskList)) warnings.push(`Impossibile leggere i dischi (${diskList.__error})`);
  const disks = list(diskList).map((d) => normalizeDisk(nodeName, d));

  const pools = [];
  if (isErr(zfsList)) {
    if (!/HTTP 50[01]/.test(zfsList.__error))
      warnings.push(`Impossibile leggere i pool ZFS (${zfsList.__error})`);
  } else {
    for (const p of list(zfsList)) {
      const detail = await settle(api.get(`/nodes/${node}/disks/zfs/${encodeURIComponent(text(p.name))}`));
      pools.push(normalizePool(nodeName, p, isErr(detail) ? null : detail));
    }
  }

  if (isErr(usage)) warnings.push(`Impossibile leggere i datastore (${usage.__error})`);
  const storages = list(usage).map((u) => ({
    node: nodeName,
    name: text(u.store),
    type: 'datastore',
    total: num(u.total),
    used: num(u.used),
    active: !u.error,
    error: text(u.error),
    shared: false,
    estimatedFull: num(u['estimated-full-date']),
  }));

  const backups = await collectPbsBackups(
    api,
    storages.filter((s) => s.active).map((s) => s.name),
  );

  const release = text(version.release, 20);
  return {
    version: `PBS ${text(version.version, 40)}${release ? `.${release}` : ''}`,
    latencyMs,
    cluster: null,
    nodes,
    certs,
    disks,
    pools,
    storages,
    guests: null,
    backups,
    failedTasks: failedTasks(tasks, nodeName),
    ceph: null,
    warnings,
  };
}
