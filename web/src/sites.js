/** Raggruppamento dei server per sede (un cluster, un nodo singolo o un Backup Server per voce). */

export const NO_SITE = 'Senza sede';

/** Nome completo: "Milano · Cluster". */
export const serverLabel = (s) => (s.site ? `${s.site} · ${s.name}` : s.name);

const RANK = { critical: 3, warning: 2, pending: 1, ok: 0 };

/**
 * Stato di una sede: offline solo se lo sono tutti i suoi server controllati;
 * un server offline in una sede che funziona conta come critico.
 */
export function siteStatus(servers) {
  const active = servers.filter((s) => s.enabled !== false && s.status !== 'disabled');
  if (!active.length) return 'disabled';
  const checked = active.filter((s) => s.status !== 'pending');
  if (checked.length && checked.every((s) => s.status === 'offline')) return 'offline';
  return active.reduce((worst, s) => {
    const st = s.status === 'offline' ? 'critical' : s.status;
    return (RANK[st] ?? 0) > (RANK[worst] ?? 0) ? st : worst;
  }, 'ok');
}

/** [{ name, servers, status }] in ordine alfabetico, "Senza sede" in fondo. */
export function groupBySite(servers) {
  const groups = new Map();
  for (const s of servers) {
    const name = s.site || NO_SITE;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(s);
  }
  return [...groups.entries()]
    .map(([name, list]) => ({
      name,
      unassigned: name === NO_SITE && !list[0].site,
      // prima i Proxmox VE, poi i Backup Server
      servers: list.sort((a, b) => (a.type === 'pbs') - (b.type === 'pbs') || a.name.localeCompare(b.name)),
      status: siteStatus(list),
    }))
    .sort((a, b) => a.unassigned - b.unassigned || a.name.localeCompare(b.name));
}

/** Nomi delle sedi esistenti, per i suggerimenti nel form. */
export const siteNames = (servers) => [...new Set(servers.map((s) => s.site).filter(Boolean))].sort();
