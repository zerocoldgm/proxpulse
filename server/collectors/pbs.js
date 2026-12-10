import { createClient } from './api-client.js';
import { normalizeHealth, normalizeWearout, normalizePool, settle, isErr } from './normalize.js';
import { collectPbsBackups } from './backups.js';

/** Raccoglie lo stato di un Proxmox Backup Server (vedi collectPve per `api`). */
export async function collectPbs(server, { api = createClient(server), nodeName = server.name } = {}) {
  const started = Date.now();
  const version = await api.get('/version');
  const latencyMs = Date.now() - started;
  const node = 'localhost';
  const warnings = [];

  const [status, diskList, zfsList, usage, tasks] = await Promise.all([
    settle(api.get(`/nodes/${node}/status`)),
    settle(api.get(`/nodes/${node}/disks/list`)),
    settle(api.get(`/nodes/${node}/disks/zfs`)),
    settle(api.get('/status/datastore-usage')),
    settle(api.get(`/nodes/${node}/tasks`, { errors: 'true', limit: '50' })),
  ]);

  const nodes = [
    {
      name: nodeName,
      online: true,
      status: 'online',
      cpu: isErr(status) ? null : (status.cpu ?? null),
      maxcpu: isErr(status) ? null : (status.cpuinfo?.cpus ?? null),
      mem: isErr(status) ? null : (status.memory?.used ?? null),
      maxmem: isErr(status) ? null : (status.memory?.total ?? null),
      uptime: isErr(status) ? null : (status.uptime ?? null),
    },
  ];
  if (isErr(status)) warnings.push(`Stato nodo non disponibile (${status.__error})`);

  const disks = [];
  if (isErr(diskList)) warnings.push(`Impossibile leggere i dischi (${diskList.__error})`);
  else
    for (const d of diskList) {
      disks.push({
        node: nodeName,
        devpath: d.devpath || `/dev/${d.name}`,
        model: d.model || '',
        vendor: d.vendor || '',
        serial: d.serial || '',
        size: d.size ?? null,
        type: d['disk-type'] || 'unknown',
        health: normalizeHealth(d.status),
        rawHealth: d.status ?? '',
        wearout: normalizeWearout(d.wearout),
        used: d.used || '',
        rpm: d.rpm ?? null,
      });
    }

  const pools = [];
  if (isErr(zfsList)) {
    if (!/HTTP 50[01]/.test(zfsList.__error))
      warnings.push(`Impossibile leggere i pool ZFS (${zfsList.__error})`);
  } else {
    for (const p of zfsList) {
      const detail = await settle(api.get(`/nodes/${node}/disks/zfs/${encodeURIComponent(p.name)}`));
      pools.push(normalizePool(nodeName, p, isErr(detail) ? null : detail));
    }
  }

  const storages = isErr(usage)
    ? []
    : usage.map((u) => ({
        node: nodeName,
        name: u.store,
        type: 'datastore',
        total: u.total ?? null,
        used: u.used ?? null,
        active: !u.error,
        error: u.error || '',
        shared: false,
        estimatedFull: u['estimated-full-date'] ?? null,
      }));
  if (isErr(usage)) warnings.push(`Impossibile leggere i datastore (${usage.__error})`);

  const backups = await collectPbsBackups(
    api,
    storages.filter((s) => s.active).map((s) => s.name),
  );

  const failedTasks = isErr(tasks)
    ? []
    : tasks
        .filter((t) => t.endtime && t.status && t.status !== 'OK' && !String(t.status).startsWith('WARNINGS'))
        .map((t) => ({
          node: nodeName,
          type: t.worker_type,
          id: t.worker_id || '',
          user: t.user,
          status: t.status,
          starttime: t.starttime,
          endtime: t.endtime,
        }));

  return {
    version: `PBS ${version.version}${version.release ? '.' + version.release : ''}`,
    latencyMs,
    cluster: null,
    nodes,
    disks,
    pools,
    storages,
    guests: null,
    backups,
    failedTasks,
    ceph: null,
    warnings,
  };
}
