import { list, num, record, text } from '../lib/clean.js';

/**
 * Funzioni di normalizzazione condivise tra PVE e PBS. Le risposte arrivano dalle API Proxmox o dai
 * report degli agent: ogni campo passa da text/num/list, così nello snapshot ha sempre il tipo previsto.
 */

export function normalizeHealth(raw) {
  const h = text(raw).toUpperCase();
  if (h === 'PASSED' || h === 'OK') return 'PASSED';
  if (h.includes('FAIL')) return 'FAILED';
  return 'UNKNOWN';
}

/** wearout restituito dalle API = % di vita residua (100 = nuovo). */
export const normalizeWearout = num;

/** Converte l'albero di `zpool status` restituito dalle API in una forma uniforme. */
export function normalizeVdevTree(children, depth = 0) {
  if (depth > 8) return []; // un albero vero ha 3-4 livelli
  return list(children).map((c) => {
    const nested = normalizeVdevTree(c.children, depth + 1);
    return {
      name: text(c.name),
      state: text(c.state),
      read: num(c.read) ?? 0,
      write: num(c.write) ?? 0,
      cksum: num(c.cksum) ?? 0,
      msg: text(c.msg),
      leaf: Boolean(c.leaf) || !nested.length,
      children: nested,
    };
  });
}

export function normalizePool(node, item, detail) {
  const d = record(detail);
  return {
    node,
    name: text(item.name),
    health: (text(item.health) || text(d.state) || 'UNKNOWN').toUpperCase(),
    size: num(item.size),
    alloc: num(item.alloc),
    free: num(item.free),
    frag: num(item.frag),
    dedup: num(item.dedup),
    status: text(d.status, 1000),
    action: text(d.action, 1000),
    scan: text(d.scan, 1000),
    errors: text(d.errors, 1000),
    devices: normalizeVdevTree(d.children),
  };
}

export async function settle(promise, fallback = null) {
  try {
    return await promise;
  } catch (err) {
    return { __error: err.message || String(err), fallback };
  }
}

export function isErr(v) {
  return v !== null && typeof v === 'object' && '__error' in v;
}

/** Dischi di un nodo (stessa forma per PVE e PBS, che usano nomi di campo diversi). */
export function normalizeDisk(node, d) {
  const rawHealth = text(d.health ?? d.status);
  return {
    node,
    devpath: text(d.devpath) || `/dev/${text(d.name)}`,
    model: text(d.model),
    vendor: text(d.vendor),
    serial: text(d.serial),
    size: num(d.size),
    type: text(d.type ?? d['disk-type']) || 'unknown',
    health: normalizeHealth(rawHealth),
    rawHealth,
    wearout: normalizeWearout(d.wearout),
    used: text(d.used),
    rpm: num(d.rpm),
  };
}

/** Task terminati con un errore (non quelli solo con avvisi). */
export function failedTasks(tasks, node) {
  return list(tasks)
    .filter((t) => t.endtime && t.status && t.status !== 'OK' && !text(t.status).startsWith('WARNINGS'))
    .map((t) => ({
      node: node ?? text(t.node),
      type: text(t.type ?? t.worker_type),
      id: text(t.id ?? t.worker_id),
      user: text(t.user),
      status: text(t.status),
      starttime: num(t.starttime),
      endtime: num(t.endtime),
    }));
}
