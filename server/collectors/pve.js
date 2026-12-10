import { createClient } from './api-client.js';
import { normalizeHealth, normalizeWearout, normalizePool, settle, isErr } from './normalize.js';
import { collectPveBackups } from './backups.js';

/**
 * Raccoglie lo stato di un server/cluster Proxmox VE.
 * `api` è il client HTTPS (modalità api) oppure i dati inviati dall'agent (modalità agent):
 * entrambi espongono get(path) con le stesse risposte delle API Proxmox.
 */
export async function collectPve(server, { api = createClient(server) } = {}) {
  const started = Date.now();
  const version = await api.get('/version'); // se fallisce, il server è offline
  const latencyMs = Date.now() - started;

  const warnings = [];
  const [clusterStatus, nodesRaw, resources, clusterTasks, ceph] = await Promise.all([
    settle(api.get('/cluster/status')),
    api.get('/nodes'),
    settle(api.get('/cluster/resources')),
    settle(api.get('/cluster/tasks')),
    settle(api.get('/cluster/ceph/status')),
  ]);

  const clusterInfo = !isErr(clusterStatus) ? clusterStatus.find((x) => x.type === 'cluster') : null;
  const quorate = clusterInfo ? Boolean(clusterInfo.quorate) : null;

  const nodes = nodesRaw
    .map((n) => ({
      name: n.node,
      online: n.status === 'online',
      status: n.status,
      cpu: n.cpu ?? null,
      maxcpu: n.maxcpu ?? null,
      mem: n.mem ?? null,
      maxmem: n.maxmem ?? null,
      uptime: n.uptime ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const disks = [];
  const pools = [];
  const storages = [];

  await Promise.all(
    nodes
      .filter((n) => n.online)
      .map(async (n) => {
        const node = encodeURIComponent(n.name);
        const [diskList, zfsList, storageList] = await Promise.all([
          settle(api.get(`/nodes/${node}/disks/list`)),
          settle(api.get(`/nodes/${node}/disks/zfs`)),
          settle(api.get(`/nodes/${node}/storage`)),
        ]);

        if (isErr(diskList)) warnings.push(`${n.name}: impossibile leggere i dischi (${diskList.__error})`);
        else
          for (const d of diskList) {
            disks.push({
              node: n.name,
              devpath: d.devpath,
              model: d.model || '',
              vendor: d.vendor || '',
              serial: d.serial || '',
              size: d.size ?? null,
              type: d.type || 'unknown',
              health: normalizeHealth(d.health),
              rawHealth: d.health ?? '',
              wearout: normalizeWearout(d.wearout),
              used: d.used || '',
              rpm: d.rpm ?? null,
            });
          }

        if (isErr(zfsList)) {
          // 501/500 se ZFS non è installato: non è un errore reale
          if (!/HTTP 50[01]/.test(zfsList.__error))
            warnings.push(`${n.name}: impossibile leggere i pool ZFS (${zfsList.__error})`);
        } else {
          for (const p of zfsList) {
            const detail = await settle(api.get(`/nodes/${node}/disks/zfs/${encodeURIComponent(p.name)}`));
            pools.push(normalizePool(n.name, p, isErr(detail) ? null : detail));
          }
        }

        if (!isErr(storageList))
          for (const s of storageList) {
            if (!s.enabled && s.enabled !== undefined) continue;
            storages.push({
              node: n.name,
              name: s.storage,
              type: s.type,
              total: s.total ?? null,
              used: s.used ?? null,
              active: Boolean(s.active),
              shared: Boolean(s.shared),
              content: s.content || '',
            });
          }
      }),
  );

  // Gli storage condivisi compaiono una volta per nodo: li deduplichiamo
  const seenShared = new Set();
  const dedupStorages = storages.filter((s) => {
    if (!s.shared) return true;
    if (seenShared.has(s.name)) return false;
    seenShared.add(s.name);
    return true;
  });

  const guests = { vmRunning: 0, vmTotal: 0, ctRunning: 0, ctTotal: 0 };
  if (!isErr(resources))
    for (const r of resources) {
      if (r.template) continue;
      if (r.type === 'qemu') {
        guests.vmTotal++;
        if (r.status === 'running') guests.vmRunning++;
      } else if (r.type === 'lxc') {
        guests.ctTotal++;
        if (r.status === 'running') guests.ctRunning++;
      }
    }

  // storage originali (anche i condivisi di ogni nodo): servono per sapere da quale nodo leggere i backup
  const backups = await collectPveBackups(api, { resources: isErr(resources) ? [] : resources, storages });

  const failedTasks = isErr(clusterTasks)
    ? []
    : clusterTasks
        .filter((t) => t.endtime && t.status && t.status !== 'OK' && !String(t.status).startsWith('WARNINGS'))
        .map((t) => ({
          node: t.node,
          type: t.type,
          id: t.id || '',
          user: t.user,
          status: t.status,
          starttime: t.starttime,
          endtime: t.endtime,
        }));

  return {
    version: `PVE ${version.version}`,
    latencyMs,
    cluster: clusterInfo ? { name: clusterInfo.name, quorate, nodes: clusterInfo.nodes } : null,
    nodes,
    disks: disks.sort((a, b) => a.node.localeCompare(b.node) || a.devpath.localeCompare(b.devpath)),
    pools,
    storages: dedupStorages,
    guests,
    backups,
    failedTasks,
    ceph: isErr(ceph)
      ? null
      : { health: ceph.health?.status || 'UNKNOWN', checks: Object.keys(ceph.health?.checks || {}) },
    warnings,
  };
}
