import { list, num, text } from '../lib/clean.js';
import { settle, isErr } from './normalize.js';

/**
 * Backup delle VM/CT.
 *
 * Proxmox VE: per ogni VM/CT la data dell'ultimo backup trovato negli storage di backup
 * (anche PBS collegati) e se è compresa in almeno un job (/cluster/backup-info/not-backed-up).
 * Proxmox Backup Server: per ogni datastore i gruppi di backup con la data dell'ultimo.
 *
 * `complete` è falso se qualche elenco non si è potuto leggere: in quel caso non si segnalano
 * backup "vecchi", perché potrebbero essere solo in uno storage non letto.
 */
const holdsBackups = (s) =>
  s.active &&
  String(s.content || '')
    .split(',')
    .includes('backup');

export async function collectPveBackups(api, { resources, storages }) {
  const guests = list(resources)
    .filter((r) => (r.type === 'qemu' || r.type === 'lxc') && !r.template && text(r.vmid, 12))
    .map((r) => ({
      vmid: text(r.vmid, 12),
      name: text(r.name),
      type: r.type === 'qemu' ? 'VM' : 'CT',
      node: text(r.node),
      status: text(r.status),
    }));
  if (!guests.length) return null;

  // storage con backup; quelli condivisi compaiono su ogni nodo: basta leggerli da uno (il primo che risponde)
  const targets = new Map();
  for (const s of storages) {
    if (!holdsBackups(s)) continue;
    const key = s.shared ? s.name : `${s.node}/${s.name}`;
    if (!targets.has(key)) targets.set(key, { name: s.name, nodes: [] });
    targets.get(key).nodes.push(s.node);
  }

  const last = new Map();
  const errors = [];
  const read = async ({ name, nodes }) => {
    for (const node of nodes) {
      const content = await settle(
        api.get(`/nodes/${encodeURIComponent(node)}/storage/${encodeURIComponent(name)}/content`, {
          content: 'backup',
        }),
      );
      if (Array.isArray(content)) return list(content);
    }
    return null;
  };
  await Promise.all(
    [...targets.values()].map(async (t) => {
      const content = await read(t);
      if (!content) return errors.push(t.name);
      for (const b of content) {
        const id = text(b.vmid, 12);
        const ctime = num(b.ctime);
        if (id && ctime && ctime > (last.get(id) || 0)) last.set(id, ctime);
      }
    }),
  );

  const notCovered = await settle(api.get('/cluster/backup-info/not-backed-up'));
  const uncovered = isErr(notCovered) ? null : new Set(list(notCovered).map((g) => text(g.vmid, 12)));

  return {
    storages: [...targets.values()].map((t) => t.name),
    errors: errors.sort(),
    complete: errors.length === 0,
    jobsKnown: uncovered !== null,
    guests: guests
      .map((g) => ({
        ...g,
        last: last.get(g.vmid) || null,
        inJob: uncovered ? !uncovered.has(g.vmid) : null,
      }))
      .sort((a, b) => Number(a.vmid) - Number(b.vmid)),
  };
}

const TYPE_LABEL = { vm: 'VM', ct: 'CT', host: 'Host' };

export async function collectPbsBackups(api, stores) {
  if (!stores.length) return null;
  const groups = [];
  const errors = [];
  await Promise.all(
    stores.map(async (store) => {
      const found = await settle(api.get(`/admin/datastore/${encodeURIComponent(store)}/groups`));
      if (!Array.isArray(found)) {
        errors.push(store);
        return;
      }
      for (const g of list(found)) {
        const type = text(g['backup-type'], 20);
        groups.push({
          store,
          type: Object.hasOwn(TYPE_LABEL, type) ? TYPE_LABEL[type] : type,
          id: text(g['backup-id']),
          last: num(g['last-backup']) || null,
          count: num(g['backup-count']),
          comment: text(g.comment),
        });
      }
    }),
  );
  return {
    stores,
    errors: errors.sort(),
    complete: errors.length === 0,
    groups: groups.sort((a, b) => a.store.localeCompare(b.store) || (b.last || 0) - (a.last || 0)),
  };
}
