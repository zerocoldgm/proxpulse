/** Funzioni di normalizzazione condivise tra PVE e PBS. */

export function normalizeHealth(raw) {
  const h = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (h === 'PASSED' || h === 'OK') return 'PASSED';
  if (h.includes('FAIL')) return 'FAILED';
  return 'UNKNOWN';
}

/** wearout restituito dalle API = % di vita residua (100 = nuovo). */
export function normalizeWearout(raw) {
  const n = Number(raw);
  return Number.isFinite(n) && raw !== '' && raw !== null ? n : null;
}

/** Converte l'albero di `zpool status` restituito dalle API in una forma uniforme. */
export function normalizeVdevTree(children = []) {
  return (children || []).map((c) => ({
    name: c.name,
    state: c.state || '',
    read: c.read ?? 0,
    write: c.write ?? 0,
    cksum: c.cksum ?? 0,
    msg: c.msg || '',
    leaf: Boolean(c.leaf) || !c.children?.length,
    children: normalizeVdevTree(c.children),
  }));
}

export function normalizePool(node, item, detail) {
  return {
    node,
    name: item.name,
    health: String(item.health || detail?.state || 'UNKNOWN').toUpperCase(),
    size: item.size ?? null,
    alloc: item.alloc ?? null,
    free: item.free ?? null,
    frag: item.frag ?? null,
    dedup: item.dedup ?? null,
    status: detail?.status || '',
    action: detail?.action || '',
    scan: detail?.scan || '',
    errors: detail?.errors || '',
    devices: normalizeVdevTree(detail?.children),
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
  return v && typeof v === 'object' && '__error' in v;
}
