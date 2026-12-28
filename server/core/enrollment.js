// @ts-check
import nodeCrypto from 'node:crypto';
import { cleanSite, PROFILES } from './servers.js';

/**
 * Registrazione automatica di una sede con un solo comando (`--site-token pps_...`).
 *
 * Ogni sede può avere un token temporaneo di registrazione: incollando lo stesso comando su tutti
 * i Proxmox VE (singoli o cluster) e Proxmox Backup Server della sede, ProxPulse riconosce tipo,
 * cluster e hostname, crea il server (o aggancia un altro nodo allo stesso cluster) e restituisce
 * all'agent il suo token definitivo (`ppa_...`).
 *
 * Revocare o far scadere il token di sede non tocca i server già collegati.
 * I token di sede stanno in `data/enrollments.json` (cifrati) e non entrano nei backup.
 */

const SITE_TOKEN_RE = /^pps_[a-f0-9]{40}$/;
const MAX_SERVERS = 200;
const MAX_CREATIONS_PER_HOUR = 25;
const HOUR = 60 * 60 * 1000;
const sha256 = (/** @type {string} */ v) => nodeCrypto.createHash('sha256').update(v).digest('hex');

/** Nomi dei nodi dichiarati in `/nodes` di un report PVE. */
function reportNodes(/** @type {any} */ r) {
  const list = r.api?.['/nodes']?.data;
  if (!Array.isArray(list)) return [];
  return list.map((n) => (typeof n?.node === 'string' ? n.node : '')).filter(Boolean);
}

/** Nome del cluster PVE visto dal report ('' se nodo singolo o PBS). */
function reportClusterName(/** @type {any} */ r) {
  if (r.clusterName) return String(r.clusterName);
  const status = r.api?.['/cluster/status']?.data;
  if (!Array.isArray(status)) return '';
  const c = status.find((x) => x && x.type === 'cluster' && typeof x.name === 'string');
  return c ? c.name.trim().slice(0, 60) : '';
}

export class EnrollmentError extends Error {}

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../lib/store.js').createStore>} deps.store
 * @param {ReturnType<typeof import('../security/crypto.js').createCrypto>} deps.crypto
 * @param {ReturnType<typeof import('./servers.js').createServers>} deps.servers
 * @param {ReturnType<typeof import('../agent/reports.js').createReports>} deps.reports
 * @param {() => number} [deps.now]
 */
export function createEnrollment({ store, crypto, servers, reports, now = Date.now }) {
  const { encrypt, decrypt } = crypto;
  const doc = store.document({
    file: 'enrollments.json',
    initial: () => [],
  });
  /** @type {Map<string, number[]>} creazioni di nuovi server per sede nell'ultima ora */
  const creationTimes = new Map();
  const load = () => /** @type {any[]} */ (doc.get());
  const save = () => doc.changed();

  const isExpired = (/** @type {any} */ entry) =>
    Boolean(entry.expiresAt && now() > Date.parse(entry.expiresAt));

  const toPublic = (/** @type {any} */ entry) => ({
    site: entry.site,
    createdAt: entry.createdAt,
    expiresAt: entry.expiresAt || null,
    expired: isExpired(entry),
    usedCount: entry.usedCount || 0,
    lastUsedAt: entry.lastUsedAt || null,
    profile: PROFILES.includes(entry.profile) ? entry.profile : 'full',
  });

  /** Trova la voce della sede (senza distinzione tra maiuscole e minuscole). */
  const findBySite = (/** @type {string} */ site) => {
    const key = cleanSite(site).toLowerCase();
    return key ? load().find((e) => e.site.toLowerCase() === key) || null : null;
  };

  /** Nome canonico della sede (riusa il nome già esistente tra i server, se c'è). */
  function canonicalSite(/** @type {string} */ name) {
    const clean = cleanSite(name);
    if (!clean) return '';
    const key = clean.toLowerCase();
    const fromServer = servers.listServers().find((s) => s.site && s.site.toLowerCase() === key)?.site;
    return fromServer || clean;
  }

  /** Elenco dei token di sede salvati (senza segreti). */
  function list() {
    return load()
      .filter((e) => !isExpired(e))
      .map(toPublic)
      .sort((a, b) => a.site.localeCompare(b.site, 'it'));
  }

  /**
   * Crea, aggiorna o rigenera il token di registrazione per una sede.
   * Se esiste già un token valido e `regenerate` è falso, lo restituisce aggiornando eventuale
   * profilo o durata così un comando già copiato resta valido.
   *
   * @param {string} rawSite
   * @param {{ ttlHours?: number | null, profile?: string, regenerate?: boolean }} [opts]
   */
  function issue(rawSite, { ttlHours = 24, profile = 'full', regenerate = false } = {}) {
    const site = canonicalSite(rawSite);
    if (!site) throw new EnrollmentError('Nome della sede obbligatorio');
    const prof = PROFILES.includes(profile) ? profile : 'full';
    /** @type {string | null} */
    let expiresAt = null;
    if (ttlHours !== null && ttlHours !== 0) {
      const h = Number(ttlHours);
      if (!Number.isFinite(h) || h < 1 || h > 24 * 365)
        throw new EnrollmentError('Durata non valida (tra 1 ora e 365 giorni, oppure senza scadenza)');
      expiresAt = new Date(now() + h * HOUR).toISOString();
    }

    const listAll = load();
    const entry = findBySite(site);
    const reuse = Boolean(entry && !regenerate && !isExpired(entry));
    if (reuse && entry) {
      entry.site = site;
      entry.profile = prof;
      entry.expiresAt = expiresAt;
      save();
      return { ...toPublic(entry), token: decrypt(entry.tokenEnc) };
    }

    const token = `pps_${nodeCrypto.randomBytes(20).toString('hex')}`;
    const next = {
      site,
      tokenEnc: encrypt(token),
      tokenHash: sha256(token),
      createdAt: new Date(now()).toISOString(),
      expiresAt,
      usedCount: 0,
      lastUsedAt: null,
      profile: prof,
    };
    if (entry) Object.assign(entry, next);
    else listAll.push(next);
    save();
    return { ...toPublic(next), token };
  }

  /** Revoca il token di registrazione della sede (i server già collegati continuano a funzionare). */
  function revoke(/** @type {string} */ rawSite) {
    const key = cleanSite(rawSite).toLowerCase();
    if (!key) return false;
    const listAll = load();
    const idx = listAll.findIndex((e) => e.site.toLowerCase() === key);
    if (idx < 0) return false;
    listAll.splice(idx, 1);
    save();
    return true;
  }

  /** Mantiene allineato il nome della sede quando viene rinominata. */
  function renameSite(/** @type {string} */ from, /** @type {string} */ to) {
    const src = cleanSite(from).toLowerCase();
    const dst = cleanSite(to);
    if (!src || !dst) return;
    const listAll = load();
    const moving = listAll.find((e) => e.site.toLowerCase() === src);
    if (!moving) return;
    const target = listAll.find((e) => e !== moving && e.site.toLowerCase() === dst.toLowerCase());
    if (target) {
      const idx = listAll.indexOf(moving);
      listAll.splice(idx, 1);
    } else {
      moving.site = dst;
    }
    save();
  }

  /** Verifica un token di sede in tempo costante; restituisce null se assente, revocato o scaduto. */
  function findByToken(/** @type {string} */ token) {
    if (!SITE_TOKEN_RE.test(token || '')) return null;
    const h = Buffer.from(sha256(token));
    const entry = load().find((e) => e.tokenHash && nodeCrypto.timingSafeEqual(Buffer.from(e.tokenHash), h));
    if (!entry || isExpired(entry)) return null;
    return toPublic(entry);
  }

  /**
   * Associa un report arrivato con `--site-token` a un server esistente della sede (es. altro nodo
   * dello stesso cluster o reinstallazione sullo stesso host) oppure crea automaticamente un nuovo
   * server nella sede e restituisce il suo token definitivo `ppa_...`.
   *
   * @param {ReturnType<typeof toPublic>} enrollment
   * @param {any} report
   */
  function enroll(enrollment, report) {
    const product = report.product === 'pbs' ? 'pbs' : 'pve';
    const siteKey = enrollment.site.toLowerCase();
    const clusterName = product === 'pve' ? reportClusterName(report) : '';
    const myNodes = product === 'pve' ? reportNodes(report) : [];
    const inSite = servers
      .listServers()
      .filter((s) => s.mode === 'agent' && (s.site || '').toLowerCase() === siteKey);

    // 1. Cerca un server esistente della sede che corrisponda a questo nodo o a questo cluster
    let matched = null;
    for (const s of inSite) {
      if (s.type !== product) continue;
      const existingReports = reports.getNodeReports(s.id);
      if (existingReports.some((r) => r.node === report.node)) {
        matched = s;
        break;
      }
      if (product === 'pve') {
        const sameCluster =
          (clusterName && existingReports.some((r) => reportClusterName(r) === clusterName)) ||
          existingReports.some((r) => {
            const theirs = reportNodes(r);
            return (
              (theirs.length > 1 && theirs.includes(report.node)) ||
              (myNodes.length > 1 && myNodes.includes(r.node))
            );
          });
        if (sameCluster) {
          matched = s;
          break;
        }
      }
      if (!existingReports.length && s.name.toLowerCase() === report.node.toLowerCase()) {
        matched = s;
        break;
      }
    }

    let created = false;
    /** @type {any} */
    let server = matched;
    if (!server) {
      if (servers.listServers().length >= MAX_SERVERS) {
        throw new EnrollmentError(`Limite massimo di ${MAX_SERVERS} server raggiunto.`);
      }
      const cutoff = now() - HOUR;
      const recent = (creationTimes.get(siteKey) || []).filter((ts) => ts > cutoff);
      if (recent.length >= MAX_CREATIONS_PER_HOUR) {
        throw new EnrollmentError(
          `Troppi nuovi server registrati in un'ora per "${enrollment.site}": riprova più tardi.`,
        );
      }
      recent.push(now());
      creationTimes.set(siteKey, recent);
      const baseName =
        clusterName && !/^cluster\b/i.test(clusterName)
          ? `Cluster ${clusterName}`
          : clusterName || report.node;
      let name = baseName.slice(0, 80);
      const usedNames = new Set(inSite.map((s) => s.name.toLowerCase()));
      if (usedNames.has(name.toLowerCase())) {
        let n = 2;
        while (usedNames.has(`${name}-${n}`.toLowerCase())) n++;
        name = `${name.slice(0, 75)}-${n}`;
      }
      server = servers.createServer({
        mode: 'agent',
        type: product,
        site: enrollment.site,
        name,
        enabled: true,
        profile: enrollment.profile,
      });
      created = true;
    }

    const entry = findBySite(enrollment.site);
    if (entry) {
      if (created) entry.usedCount = (entry.usedCount || 0) + 1;
      entry.lastUsedAt = new Date(now()).toISOString();
      save();
    }

    return {
      server,
      token: servers.getAgentToken(server.id),
      created,
    };
  }

  return {
    list,
    issue,
    revoke,
    renameSite,
    findByToken,
    enroll,
  };
}
