import { list, num, record, text } from '../lib/clean.js';
import {
  detectProxmoxEol,
  failedTasks,
  isErr,
  normalizeAptUpdates,
  normalizeDisk,
  normalizeNodeCert,
  normalizePool,
  settle,
} from './normalize.js';
import { collectPbsBackups } from './backups.js';

/** Raccoglie lo stato di un Proxmox Backup Server (vedi collectPve per `api`). */
export async function collectPbs(server, { api, nodeName = server.name }) {
  const started = Date.now();
  const version = record(await api.get('/version'));
  const latencyMs = Date.now() - started;
  const node = 'localhost';
  const warnings = [];

  const [statusRaw, diskList, zfsList, usage, tasks, certInfo, aptList, recentTasksRaw] = await Promise.all([
    settle(api.get(`/nodes/${node}/status`)),
    settle(api.get(`/nodes/${node}/disks/list`)),
    settle(api.get(`/nodes/${node}/disks/zfs`)),
    settle(api.get('/status/datastore-usage')),
    settle(api.get(`/nodes/${node}/tasks`, { errors: 'true', limit: '50' })),
    settle(api.get(`/nodes/${node}/certificates/info`)),
    settle(api.get(`/nodes/${node}/apt/update`)),
    settle(api.get(`/nodes/${node}/tasks-recent`)).then((r) =>
      isErr(r) ? settle(api.get(`/nodes/${node}/tasks`, { limit: '40' })) : r,
    ),
  ]);
  const cert = isErr(certInfo) ? null : normalizeNodeCert(nodeName, certInfo);
  const certs = cert ? [cert] : [];
  const aptUpd = isErr(aptList) ? null : normalizeAptUpdates(nodeName, aptList);
  const aptUpdates = aptUpd ? [aptUpd] : [];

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

  const activeStores = storages.filter((s) => s.active).map((s) => s.name);
  const backups = await collectPbsBackups(api, activeStores);

  // PBS Deep-Dive: deduplica, stato GC, ultimo Verify e ultimo Sync per datastore
  const usageByStore = new Map(list(usage).map((u) => [text(u.store), u]));
  const recentTasks = isErr(recentTasksRaw) ? [] : list(recentTasksRaw);
  const lastOkTask = (store, pattern) => {
    let best = null;
    for (const t of recentTasks) {
      if (!t?.endtime || t.status !== 'OK') continue;
      const type = text(t.worker_type ?? t.type);
      const id = text(t.worker_id ?? t.id);
      if (!pattern.test(type)) continue;
      if (store && id && !id.startsWith(`${store}:`) && id !== store && !id.includes(store)) continue;
      const end = num(t.endtime);
      if (end && (!best || end > best)) best = end;
    }
    return best;
  };

  const pbsStores = await Promise.all(
    activeStores.map(async (store) => {
      const dsStatusRaw = await settle(api.get(`/admin/datastore/${encodeURIComponent(store)}/status`));
      const dsStatus = isErr(dsStatusRaw) ? {} : record(dsStatusRaw);
      const u = record(usageByStore.get(store));
      const gc = record(dsStatus['gc-status'] ?? u['gc-status']);
      const dedup =
        num(gc['deduplication-factor']) ??
        num(dsStatus['deduplication-factor']) ??
        (num(gc['index-data-bytes']) && num(gc['disk-bytes'])
          ? Number((num(gc['index-data-bytes']) / Math.max(1, num(gc['disk-bytes']))).toFixed(2))
          : null);
      return {
        store,
        dedupFactor: dedup !== null ? Number(dedup.toFixed(2)) : null,
        gcDiskBytes: num(gc['disk-bytes']),
        gcIndexBytes: num(gc['index-data-bytes']),
        gcRemovedBytes: num(gc['removed-bytes']),
        gcAt: lastOkTask(store, /garbage/i),
        verifyAt: lastOkTask(store, /verif/i),
        syncAt: lastOkTask(store, /sync/i),
      };
    }),
  );

  const verText = text(version.version, 40);
  const release = text(version.release, 20);
  return {
    version: `PBS ${verText}${release ? `.${release}` : ''}`,
    eol: detectProxmoxEol('pbs', verText),
    latencyMs,
    cluster: null,
    nodes,
    certs,
    aptUpdates,
    pbsHealth: pbsStores.length ? { stores: pbsStores } : null,
    disks,
    pools,
    storages,
    guests: null,
    guestList: [],
    backups,
    failedTasks: failedTasks(tasks, nodeName),
    ceph: null,
    warnings,
  };
}
