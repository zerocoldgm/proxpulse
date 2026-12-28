// @ts-check
/**
 * Regole che decidono lo stato di dischi, pool ZFS, storage e backup: un solo posto per il server
 * (che ne ricava problemi e avvisi, vedi server/core/health.js) e per l'interfaccia (che colora le righe).
 * Ogni funzione `…Problems` elenca i problemi con gravità e tipo; `…Status` ne dà il riassunto.
 */

import { isWorse } from './severity.js';

/**
 * @typedef {{
 *   wearoutWarn: number,
 *   wearoutCrit: number,
 *   storageWarn: number,
 *   storageCrit: number,
 *   guestBackupWarnHours: number,
 *   guestBackupCritHours: number,
 *   diskTempWarn?: number,
 *   diskTempCrit?: number,
 *   certWarnDays?: number,
 *   certCritDays?: number,
 * }} Thresholds
 */
/** @typedef {{ severity: 'warning' | 'critical', kind: string, [extra: string]: any }} Problem */

const POOL_OK = new Set(['ONLINE']);
const DEVICE_OK = new Set(['ONLINE', 'AVAIL', 'INUSE', '']);
const tempWarn = (/** @type {Thresholds | undefined} */ t) => t?.diskTempWarn ?? 55;
const tempCrit = (/** @type {Thresholds | undefined} */ t) => t?.diskTempCrit ?? 65;

/** La più grave tra le gravità dei problemi, `ok` se non ce ne sono. */
export const worst = (/** @type {{ severity: string }[]} */ problems) =>
  problems.reduce((w, p) => (isWorse(p.severity, w) ? p.severity : w), 'ok');

/** Percentuale occupata (0 se il totale non è noto). */
export const usedPct = (/** @type {number} */ used, /** @type {number} */ total) =>
  total ? (used / total) * 100 : 0;

/** Riempimento rispetto alle soglie dello spazio. */
export const fillStatus = (/** @type {number} */ pct, /** @type {Thresholds} */ t) =>
  pct >= t.storageCrit ? 'critical' : pct >= t.storageWarn ? 'warning' : 'ok';

/* ---------------- dischi visti da Proxmox ---------------- */

/**
 * Problemi di un disco: SMART fallito (`failed`), SSD usurato (`worn`), temperatura alta (`hot`)
 * e contatori SMART pre-guasto (`smart_errors`).
 * @returns {Problem[]}
 */
export function diskProblems(d, t) {
  /** @type {Problem[]} */
  const out = [];
  if (d.health === 'FAILED') out.push({ severity: 'critical', kind: 'failed' });
  if (d.wearout !== null && d.wearout !== undefined) {
    if (d.wearout <= t.wearoutCrit) out.push({ severity: 'critical', kind: 'worn' });
    else if (d.wearout <= t.wearoutWarn) out.push({ severity: 'warning', kind: 'worn' });
  }
  if (typeof d.temp === 'number' && Number.isFinite(d.temp)) {
    if (d.temp >= tempCrit(t)) out.push({ severity: 'critical', kind: 'hot', temp: d.temp });
    else if (d.temp >= tempWarn(t)) out.push({ severity: 'warning', kind: 'hot', temp: d.temp });
  }
  if (d.reallocated > 0 || d.pending > 0 || d.uncorrectable > 0 || d.mediaErrors > 0) {
    out.push({ severity: 'warning', kind: 'smart_errors' });
  }
  return out;
}

/** Stato di un disco; `pending` se SMART non dice nulla e non ci sono altri problemi. */
export function diskStatus(d, t) {
  const status = worst(diskProblems(d, t));
  return status === 'ok' && d.health === 'UNKNOWN' ? 'pending' : status;
}

/**
 * Problemi aggiuntivi di un disco di controller RAID hardware / mdadm rispetto alle soglie:
 * temperatura elevata (`hot`) e usura SSD (`worn`).
 * @returns {Problem[]}
 */
export function hwDriveProblems(d, t) {
  /** @type {Problem[]} */
  const out = [];
  if (typeof d.tempC === 'number' && Number.isFinite(d.tempC)) {
    if (d.tempC >= tempCrit(t)) out.push({ severity: 'critical', kind: 'hot', temp: d.tempC });
    else if (d.tempC >= tempWarn(t)) out.push({ severity: 'warning', kind: 'hot', temp: d.tempC });
  }
  if (d.wearout !== null && d.wearout !== undefined && typeof d.wearout === 'number') {
    if (d.wearout <= (t?.wearoutCrit ?? 5)) out.push({ severity: 'critical', kind: 'worn' });
    else if (d.wearout <= (t?.wearoutWarn ?? 20)) out.push({ severity: 'warning', kind: 'worn' });
  }
  return out;
}

/** Stato complessivo di un disco RAID hardware / mdadm (salute del controller + temperatura/usura). */
export function hwDriveStatus(d, t) {
  const base = d.health === 'critical' || d.health === 'warning' || d.health === 'ok' ? d.health : 'pending';
  const extra = worst(hwDriveProblems(d, t));
  return isWorse(extra, base) ? extra : base;
}

/* ---------------- pool ZFS ---------------- */

/** Contatore di errori (read/write/cksum) diverso da zero. */
export function nonZero(v) {
  const s = String(v ?? '0').trim();
  return s !== '' && s !== '0';
}

const deviceState = (dev) => String(dev.state || '').toUpperCase();
const hasIoErrors = (dev) => nonZero(dev.read) || nonZero(dev.write) || nonZero(dev.cksum);

/** Stato di una riga dell'albero di un pool (disco o gruppo di dischi). */
export function deviceStatus(dev) {
  const state = deviceState(dev);
  if (!DEVICE_OK.has(state)) return dev.leaf ? 'critical' : 'warning';
  if (hasIoErrors(dev)) return 'warning';
  return state ? 'ok' : 'pending';
}

/** Dispositivi anomali nell'albero di un pool: in uno stato non sano, oppure dischi con errori di I/O. */
export function findBadDevices(devices, path = []) {
  const bad = [];
  for (const d of devices || []) {
    const state = deviceState(d);
    if (!DEVICE_OK.has(state) || (d.leaf && hasIoErrors(d))) {
      bad.push({
        name: d.name,
        state,
        read: d.read,
        write: d.write,
        cksum: d.cksum,
        msg: d.msg,
        leaf: d.leaf,
        path: [...path, d.name],
      });
    }
    bad.push(...findBadDevices(d.children, [...path, d.name]));
  }
  return bad;
}

/**
 * Problemi di un pool ZFS: pool non ONLINE (`health`), disco in stato anomalo (`device`),
 * disco con errori di I/O (`io`), ricostruzione in corso (`resilver`), errori sui dati (`errors`).
 * Lo spazio occupato è a parte (fillStatus).
 * @returns {Problem[]}
 */
export function poolProblems(pool) {
  /** @type {Problem[]} */
  const out = [];
  if (!POOL_OK.has(pool.health)) out.push({ severity: 'critical', kind: 'health' });
  for (const device of findBadDevices(pool.devices)) {
    if (!DEVICE_OK.has(device.state)) {
      // un gruppo degradato è già detto dal suo disco e dallo stato del pool
      if (device.leaf) out.push({ severity: 'critical', kind: 'device', device });
    } else out.push({ severity: 'warning', kind: 'io', device });
  }
  if (pool.scan && /resilver in progress/i.test(pool.scan)) {
    out.push({ severity: 'warning', kind: 'resilver' });
  }
  if (pool.errors && !/no known data errors/i.test(pool.errors))
    out.push({ severity: 'warning', kind: 'errors' });
  return out;
}

export const poolStatus = (pool) => worst(poolProblems(pool));

/* ---------------- storage e datastore ---------------- */

/**
 * Problemi di uno storage: errore di lettura (`error`), non attivo (`inactive`), troppo pieno (`full`).
 * @returns {Problem[]}
 */
export function storageProblems(s, t) {
  /** @type {Problem[]} */
  const out = [];
  if (s.error) out.push({ severity: 'critical', kind: 'error' });
  else if (!s.active) out.push({ severity: 'warning', kind: 'inactive' });
  const pct = usedPct(s.used, s.total);
  const fill = fillStatus(pct, t);
  if (fill !== 'ok') out.push({ severity: fill, kind: 'full', pct });
  return out;
}

export const storageStatus = (s, t) => worst(storageProblems(s, t));

/* ---------------- backup delle VM/CT ---------------- */

/** Età di un backup rispetto alle soglie; `age` in secondi. */
const ageStatus = (/** @type {number} */ age, /** @type {Thresholds} */ t) =>
  age >= t.guestBackupCritHours * 3600 ? 'critical' : age >= t.guestBackupWarnHours * 3600 ? 'warning' : 'ok';

/** @type {{ status: 'pending', kind: string }} */
const UNVERIFIED = { status: 'pending', kind: 'unverified' };

/**
 * Un backup recente è a posto comunque; uno vecchio lo è davvero solo se l'elenco dei backup è
 * completo: altrimenti uno più nuovo potrebbe essere nello storage che non si è riusciti a leggere.
 * @returns {{ status: 'pending' | 'ok' | 'warning' | 'critical', kind: string, age?: number }}
 */
function byAge(age, complete, thresholds) {
  const status = ageStatus(age, thresholds);
  if (status === 'ok') return { status, kind: 'ok', age };
  return complete ? { status, kind: 'old', age } : UNVERIFIED;
}

/**
 * Stato del backup di una VM/CT.
 *  - `ignored`: esclusa dal controllo dal pannello;
 *  - `nojob`: in nessun job di backup;
 *  - `unverified`: nessun backup recente visto, ma l'elenco dei backup non è completo;
 *  - `none`: nessun backup;
 *  - `old` / `ok`: in base all'età (`age`, secondi) dell'ultimo backup.
 * @param {{ inJob?: boolean, last?: number | null }} guest
 * @param {{ complete: boolean, ignored: boolean, thresholds: Thresholds, now: number }} context `now` in secondi
 * @returns {{ status: 'disabled' | 'pending' | 'ok' | 'warning' | 'critical', kind: string, age?: number }}
 */
export function guestBackupState(guest, { complete, ignored, thresholds, now }) {
  if (ignored) return { status: 'disabled', kind: 'ignored' };
  if (guest.inJob === false) return { status: 'warning', kind: 'nojob' };
  if (!guest.last) return complete ? { status: 'warning', kind: 'none' } : UNVERIFIED;
  return byAge(now - guest.last, complete, thresholds);
}

/**
 * Stato di un datastore di Backup Server dall'ultimo backup ricevuto (`last`, secondi; 0 = nessuno):
 * `empty`, `unverified` (elenco non completo), `old` oppure `ok`.
 * @param {number} last
 * @param {{ complete: boolean, thresholds: Thresholds, now: number }} context
 * @returns {{ status: 'pending' | 'ok' | 'warning' | 'critical', kind: string, age?: number }}
 */
export function storeBackupState(last, { complete, thresholds, now }) {
  if (!last) return complete ? { status: 'pending', kind: 'empty' } : UNVERIFIED;
  return byAge(now - last, complete, thresholds);
}

/** Ultimo backup ricevuto per ogni datastore: Map nome → secondi (0 se nessuno). */
export function newestByStore(groups) {
  const newest = new Map();
  for (const g of groups || []) newest.set(g.store, Math.max(newest.get(g.store) || 0, g.last || 0));
  return newest;
}

/* ---------------- certificati TLS dei nodi ---------------- */

const certWarn = (/** @type {Thresholds | undefined} */ t) => t?.certWarnDays ?? 30;
const certCrit = (/** @type {Thresholds | undefined} */ t) => t?.certCritDays ?? 7;

/**
 * Giorni interi rimanenti prima della scadenza del certificato TLS (negativo se già scaduto).
 * @param {{ notAfter?: number | null }} cert
 * @param {number} [nowSec]
 * @returns {number | null}
 */
export function certDaysLeft(cert, nowSec = Date.now() / 1000) {
  if (!cert || typeof cert.notAfter !== 'number' || !Number.isFinite(cert.notAfter) || cert.notAfter <= 0)
    return null;
  return Math.floor((cert.notAfter - nowSec) / 86400);
}

/**
 * Problemi del certificato TLS di un nodo rispetto alle soglie (default 30 giorni attenzione, 7 giorni critico).
 * @param {{ notAfter?: number | null }} cert
 * @param {Thresholds | undefined} t
 * @param {number} [nowSec]
 * @returns {Problem[]}
 */
export function certProblems(cert, t, nowSec = Date.now() / 1000) {
  const daysLeft = certDaysLeft(cert, nowSec);
  if (daysLeft === null || typeof cert.notAfter !== 'number') return [];
  if (cert.notAfter <= nowSec) return [{ severity: 'critical', kind: 'expired', daysLeft }];
  if (daysLeft <= certCrit(t)) return [{ severity: 'critical', kind: 'expiring', daysLeft }];
  if (daysLeft <= certWarn(t)) return [{ severity: 'warning', kind: 'expiring', daysLeft }];
  return [];
}

/** Stato complessivo del certificato TLS (`ok`, `warning`, `critical`, oppure `pending` se assente). */
export function certStatus(cert, t, nowSec = Date.now() / 1000) {
  if (!cert || typeof cert.notAfter !== 'number') return 'pending';
  return worst(certProblems(cert, t, nowSec));
}

/* ---------------- indice di salute globale / per sede (0..100) ---------------- */

/**
 * Calcola l'indice sintetico di salute 0..100 per un insieme di server (tutta la flotta o una sede).
 * Penalizza server/nodi offline, dischi guasti, RAID degradati, certificati critici e UPS su batteria.
 * @param {any[]} servers
 * @param {Thresholds | undefined} thresholds
 * @returns {{ score: number, status: 'ok' | 'warning' | 'critical', label: string, criticalCount: number, warningCount: number }}
 */
export function computeHealthScore(servers, thresholds) {
  const active = (servers || []).filter((s) => s && s.enabled !== false && !s.pending);
  if (!active.length)
    return { score: 100, status: 'ok', label: 'In attesa', criticalCount: 0, warningCount: 0 };

  let penalty = 0;
  let offlineServers = 0;
  let offlineNodes = 0;
  let criticalCount = 0;
  let warningCount = 0;

  for (const s of active) {
    if (!s.reachable) {
      offlineServers++;
      criticalCount++;
      continue;
    }
    for (const n of s.nodes || []) {
      if (!n.online) {
        offlineNodes++;
        criticalCount++;
      }
    }
    for (const d of s.disks || []) {
      const st = diskStatus(d, thresholds);
      if (st === 'critical') criticalCount++;
      else if (st === 'warning') warningCount++;
    }
    for (const p of s.pools || []) {
      const st = poolStatus(p);
      if (st === 'critical') criticalCount++;
      else if (st === 'warning') warningCount++;
    }
    for (const h of s.hwraid || []) {
      for (const a of h.arrays || []) {
        if (a.health === 'critical') criticalCount++;
        else if (a.health === 'warning') warningCount++;
      }
      for (const d of h.drives || []) {
        const st = hwDriveStatus(d, thresholds);
        if (st === 'critical') criticalCount++;
        else if (st === 'warning') warningCount++;
      }
    }
    for (const c of s.certs || []) {
      const st = certStatus(c, thresholds);
      if (st === 'critical') criticalCount++;
      else if (st === 'warning') warningCount++;
    }
    for (const u of s.ups || []) {
      if (u.health === 'critical') criticalCount++;
      else if (u.health === 'warning') warningCount++;
    }
  }

  const nonOfflineCrit = Math.max(0, criticalCount - offlineServers - offlineNodes);
  penalty += Math.min(45, offlineServers * 18);
  penalty += Math.min(24, offlineNodes * 10);
  penalty += Math.min(35, nonOfflineCrit * 9);
  penalty += Math.min(18, warningCount * 3);

  const score = Math.max(0, Math.min(100, Math.round(100 - penalty)));
  const status =
    score < 60 || offlineServers > 0 ? 'critical' : score < 88 || criticalCount > 0 ? 'warning' : 'ok';
  const label = score >= 92 ? 'Eccellente' : score >= 78 ? 'Buono' : score >= 55 ? 'Attenzione' : 'Critico';
  return { score, status, label, criticalCount, warningCount };
}
