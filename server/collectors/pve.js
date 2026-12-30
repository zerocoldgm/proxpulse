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
import { collectPveBackups } from './backups.js';

/**
 * Raccoglie lo stato di un server/cluster Proxmox VE.
 * `api` è il client HTTPS (modalità api) oppure i dati inviati dall'agent (modalità agent):
 * entrambi espongono get(path) con le stesse risposte delle API Proxmox.
 */
export async function collectPve(_server, { api }) {
  const started = Date.now();
  const version = record(await api.get('/version')); // se fallisce, il server è offline
  const latencyMs = Date.now() - started;

  const warnings = [];
  const [clusterStatus, nodesRaw, resources, clusterTasks, ceph] = await Promise.all([
    settle(api.get('/cluster/status')),
    api.get('/nodes'),
    settle(api.get('/cluster/resources')),
    settle(api.get('/cluster/tasks')),
    settle(api.get('/cluster/ceph/status')),
  ]);

  const clusterInfo = list(clusterStatus).find((x) => x.type === 'cluster');

  const nodes = list(nodesRaw)
    .map((n) => ({
      name: text(n.node),
      online: n.status === 'online',
      status: text(n.status),
      cpu: num(n.cpu),
      maxcpu: num(n.maxcpu),
      mem: num(n.mem),
      maxmem: num(n.maxmem),
      uptime: num(n.uptime),
    }))
    .filter((n) => n.name)
    .sort((a, b) => a.name.localeCompare(b.name));

  const disks = [];
  const pools = [];
  const storages = [];
  const certs = [];
  const aptUpdates = [];

  await Promise.all(
    nodes
      .filter((n) => n.online)
      .map(async (n) => {
        const node = encodeURIComponent(n.name);
        const [diskList, zfsList, storageList, certInfo, aptList] = await Promise.all([
          settle(api.get(`/nodes/${node}/disks/list`)),
          settle(api.get(`/nodes/${node}/disks/zfs`)),
          settle(api.get(`/nodes/${node}/storage`)),
          settle(api.get(`/nodes/${node}/certificates/info`)),
          settle(api.get(`/nodes/${node}/apt/update`)),
        ]);

        if (!isErr(certInfo)) {
          const cert = normalizeNodeCert(n.name, certInfo);
          if (cert) certs.push(cert);
        }
        if (!isErr(aptList)) {
          const upd = normalizeAptUpdates(n.name, aptList);
          if (upd) aptUpdates.push(upd);
        }

        if (isErr(diskList)) warnings.push(`${n.name}: impossibile leggere i dischi (${diskList.__error})`);
        else for (const d of list(diskList)) disks.push(normalizeDisk(n.name, d));

        if (isErr(zfsList)) {
          // 501/500 se ZFS non è installato: non è un errore reale
          if (!/HTTP 50[01]/.test(zfsList.__error))
            warnings.push(`${n.name}: impossibile leggere i pool ZFS (${zfsList.__error})`);
        } else {
          for (const p of list(zfsList)) {
            const detail = await settle(
              api.get(`/nodes/${node}/disks/zfs/${encodeURIComponent(text(p.name))}`),
            );
            pools.push(normalizePool(n.name, p, isErr(detail) ? null : detail));
          }
        }

        for (const s of list(storageList)) {
          if (!s.enabled && s.enabled !== undefined) continue;
          storages.push({
            node: n.name,
            name: text(s.storage),
            type: text(s.type),
            total: num(s.total),
            used: num(s.used),
            active: Boolean(s.active),
            shared: Boolean(s.shared),
            content: text(s.content),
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
  const guestList = [];
  for (const r of list(resources)) {
    if (r.template) continue;
    if (r.type !== 'qemu' && r.type !== 'lxc') continue;
    if (r.type === 'qemu') {
      guests.vmTotal++;
      if (r.status === 'running') guests.vmRunning++;
    } else {
      guests.ctTotal++;
      if (r.status === 'running') guests.ctRunning++;
    }
    if (guestList.length < 500) {
      guestList.push({
        vmid: num(r.vmid),
        name: text(r.name, 80) || `${r.type === 'qemu' ? 'VM' : 'CT'} ${r.vmid ?? ''}`.trim(),
        type: r.type,
        node: text(r.node, 64),
        status: text(r.status, 24) || 'unknown',
        cpu: num(r.cpu),
        maxcpu: num(r.maxcpu),
        mem: num(r.mem),
        maxmem: num(r.maxmem),
        disk: num(r.disk),
        maxdisk: num(r.maxdisk),
        uptime: num(r.uptime),
      });
    }
  }
  guestList.sort((a, b) => (a.vmid ?? 0) - (b.vmid ?? 0));

  // storage originali (anche i condivisi di ogni nodo): servono per sapere da quale nodo leggere i backup
  const backups = await collectPveBackups(api, { resources: list(resources), storages });
  const cephHealth = isErr(ceph) ? null : record(record(ceph).health);
  const cephStatus = text(cephHealth?.status);
  const verText = text(version.version, 40);

  return {
    version: `PVE ${verText}`,
    eol: detectProxmoxEol('pve', verText),
    latencyMs,
    cluster: clusterInfo
      ? { name: text(clusterInfo.name), quorate: Boolean(clusterInfo.quorate), nodes: num(clusterInfo.nodes) }
      : null,
    nodes,
    certs: certs.sort((a, b) => a.node.localeCompare(b.node)),
    aptUpdates: aptUpdates.sort((a, b) => a.node.localeCompare(b.node)),
    disks: disks.sort((a, b) => a.node.localeCompare(b.node) || a.devpath.localeCompare(b.devpath)),
    pools,
    storages: dedupStorages,
    guests,
    guestList,
    backups,
    failedTasks: failedTasks(clusterTasks),
    ceph: cephStatus
      ? {
          health: cephStatus,
          checks: Object.keys(record(cephHealth?.checks)).map((k) => text(k, 80)),
        }
      : null,
    warnings,
  };
}
