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

/**
 * Seleziona e normalizza il certificato TLS attivo di un nodo PVE o PBS da `/nodes/{node}/certificates/info`.
 * Su PVE dà priorità a `pveproxy-ssl.pem` (ACME / custom) rispetto a `pve-ssl.pem` (default del nodo),
 * ignorando la CA di cluster `pve-root-ca.pem`. Su PBS usa `proxy.pem`.
 */
export function normalizeNodeCert(node, rawList) {
  const entries = list(rawList, 32).filter((c) => {
    const na = num(c?.notafter);
    return na !== null && na > 0;
  });
  if (!entries.length) return null;

  const byFile = (name) => entries.find((c) => text(c.filename, 64) === name);
  const chosen =
    byFile('pveproxy-ssl.pem') ||
    byFile('proxy.pem') ||
    byFile('pve-ssl.pem') ||
    entries.find((c) => !/root-ca|ca\.pem/i.test(text(c.filename, 64)));
  if (!chosen) return null;

  const filename = text(chosen.filename, 64) || 'cert.pem';
  const subject = text(chosen.subject, 240);
  const issuer = text(chosen.issuer, 240);
  const notBefore = num(chosen.notbefore);
  const notAfter = num(chosen.notafter);
  const fingerprint = text(chosen.fingerprint, 128);
  const san = (Array.isArray(chosen.san) ? chosen.san.slice(0, 16) : [])
    .map((x) => text(x, 120))
    .filter(Boolean);

  let kind = 'custom';
  if (/let'?s encrypt|zerossl|buypass|google trust services|acme/i.test(issuer)) {
    kind = 'acme';
  } else if (
    /proxmox/i.test(issuer) ||
    (subject && issuer && subject === issuer) ||
    (filename === 'pve-ssl.pem' && !issuer)
  ) {
    kind = 'self-signed';
  }

  return {
    node,
    filename,
    subject,
    issuer,
    kind,
    notBefore,
    notAfter,
    fingerprint,
    san,
  };
}

/** Normalizza la lista di pacchetti APT pendenti da `/nodes/{node}/apt/update` (sola lettura). */
export function normalizeAptUpdates(node, rawList) {
  if (!Array.isArray(rawList)) return null;
  const pkgs = list(rawList, 500);
  let security = 0;
  let proxmox = 0;
  const highlights = [];
  for (const p of pkgs) {
    const name = text(p?.Package, 80);
    if (!name) continue;
    const origin = text(p?.Origin, 80);
    const isSec = /security/i.test(origin) || /security/i.test(text(p?.Section, 80));
    const isPve = /^(pve-|proxmox-|zfs|qemu|lxc|corosync)/i.test(name);
    if (isSec) security++;
    if (isPve) proxmox++;
    if (highlights.length < 12 && (isSec || isPve)) {
      highlights.push({
        name,
        oldVersion: text(p?.OldVersion, 48),
        newVersion: text(p?.Version, 48),
        security: isSec,
      });
    }
  }
  return { node, total: pkgs.length, security, proxmox, highlights };
}

/** Rileva se una versione Proxmox VE o PBS è fuori supporto (End-of-Life). */
export function detectProxmoxEol(type, rawVersion) {
  const m = String(rawVersion || '').match(/(\d+)\.(\d+)/);
  if (!m) return { eol: false, major: null, note: '' };
  const major = Number(m[1]);
  if (type === 'pve' && major > 0 && major < 8) {
    return {
      eol: true,
      major,
      note: `Proxmox VE ${major} è fuori supporto ufficiale (EOL): pianifica l'aggiornamento a PVE 8/9.`,
    };
  }
  if (type === 'pbs' && major > 0 && major < 3) {
    return {
      eol: true,
      major,
      note: `Proxmox Backup Server ${major} è fuori supporto ufficiale (EOL): pianifica l'aggiornamento a PBS 3.`,
    };
  }
  return { eol: false, major, note: '' };
}
