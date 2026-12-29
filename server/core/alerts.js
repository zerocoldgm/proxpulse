// @ts-check
import { isWorse } from '../../shared/severity.js';

/** @typedef {import('../../shared/types.js').Issue} Issue */

/**
 * Problema aperto, ricordato tra un controllo e l'altro (e tra un riavvio e l'altro).
 * @typedef {Issue & {
 *   key: string, serverId: string, server: string, site?: string, tags?: string[],
 *   firstSeen: string, lastSeen: string, remindedAt: string,
 *   ackedAt?: string, muted?: boolean,
 * }} AlertEntry
 */

/**
 * Problemi attivi e storico degli eventi, salvati in data/alerts.json così un riavvio
 * di ProxPulse non fa perdere né ripetere le notifiche.
 *
 * Ad ogni controllo i problemi di un server vengono confrontati con quelli già noti:
 *   open      problema nuovo
 *   resolved  problema sparito
 *   reminder  problema critico ancora aperto dopo N ore (vedi dueReminders)
 *
 * Gli eventi di una sede in manutenzione hanno `muted: true` e non vengono notificati;
 * i problemi "presi in carico" (acknowledge) non generano promemoria.
 *
 * Subito dopo l'avvio gli agent non hanno ancora inviato dati e le sedi sembrerebbero offline:
 * per qualche minuto (AGENT_STALE_MIN + 1) i confronti sono sospesi, per non mandare falsi allarmi.
 */
const HISTORY_MAX = 500;
const REMIND = new Set(['critical', 'offline']);
const issueKey = (serverId, issue) =>
  `${serverId}|${issue.category}|${issue.id || issue.message.replace(/\d+(\.\d+)?%/g, '')}`;

/**
 * Avvisi "morbidi" soggetti a guardia anti-flapping (devono confermarsi per N letture consecutive):
 * solo warning su soglie numeriche/rete; guasti critici, offline, RAID degradati e SMART FAILED
 * scattano SEMPRE immediatamente al primo controllo.
 */
function isFlappableWarning(issue) {
  if (issue.severity !== 'warning') return false;
  if (issue.category === 'storage') return true;
  const id = String(issue.id || '');
  return (
    id.startsWith('disk-temp|') ||
    id.startsWith('hw-temp|') ||
    id.startsWith('nic-speed|') ||
    id.startsWith('ntp|')
  );
}

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../lib/store.js').createStore>} deps.store
 * @param {number} deps.staleMin   minuti senza dati prima che una sede risulti offline
 * @param {number} [deps.startedAt]  avvio di ProxPulse (0 nei test: nessun periodo di attesa)
 */
export function createAlerts({ store, staleMin, startedAt = Date.now() }) {
  const doc = store.document({
    file: 'alerts.json',
    delayMs: 1000,
    initial: () => ({ active: [], history: [] }),
    decode: (raw) => ({
      active: new Map((raw.active || []).map((a) => [a.key, a])),
      history: Array.isArray(raw.history) ? raw.history.slice(0, HISTORY_MAX) : [],
    }),
    encode: (state) => ({ active: [...state.active.values()], history: state.history }),
  });

  /** @type {Map<string, AlertEntry>} */
  let active = new Map(); // key -> problema
  /** @type {any[]} */
  let history = [];
  /** @type {Map<string, number>} letture consecutive di avvisi morbidi prima di aprire l'allarme */
  const pendingHits = new Map();

  function load() {
    ({ active, history } = doc.get());
  }

  const scheduleSave = () => doc.changed();

  function record(events) {
    history.unshift(...events);
    history.length = Math.min(history.length, HISTORY_MAX);
    if (events.length) scheduleSave();
    return events;
  }

  const graceMs = (staleMin + 1) * 60 * 1000;
  const inStartupGrace = () => Date.now() - startedAt < graceMs;

  /**
   * Confronta i problemi attuali di un server con quelli noti e restituisce gli eventi.
   * `unseen(problema)` dice se un problema non è verificabile adesso (sede offline, nodo spento):
   * in quel caso resta aperto, invece di risultare "risolto" solo perché non si vede.
   *
   * @param {{ id: string, name: string, site?: string, tags?: string[] }} server
   * @param {Issue[]} issues
   * @param {{ now?: Date, unseen?: (entry: any) => boolean, muted?: boolean, flappingChecks?: number }} [options]
   */
  function trackIssues(
    server,
    issues,
    { now = new Date(), unseen = () => false, muted = false, flappingChecks = 1 } = {},
  ) {
    load();
    if (inStartupGrace()) return [];
    const requiredHits = Math.max(1, Math.floor(Number(flappingChecks) || 1));
    const at = now.toISOString();
    const srvMeta = {
      site: server.site || '',
      tags: Array.isArray(server.tags) ? server.tags : [],
    };
    const seen = new Set();
    const pendingSeen = new Set();
    const events = [];
    for (const issue of issues) {
      if (issue.severity === 'info') continue;
      const key = issueKey(server.id, issue);
      seen.add(key);
      const known = active.get(key);
      if (known) {
        pendingHits.delete(key);
        // lo stesso problema è peggiorato (es. backup vecchio da "attenzione" a "critico"): nuovo avviso
        const worse = isWorse(issue.severity, known.severity);
        Object.assign(known, issue, srvMeta, { lastSeen: at, server: server.name });
        if (worse) {
          known.remindedAt = at;
          events.push({ ...known, kind: 'open', at, escalated: true, ...(muted ? { muted: true } : {}) });
        }
        continue;
      }
      if (requiredHits > 1 && isFlappableWarning(issue)) {
        const hits = (pendingHits.get(key) || 0) + 1;
        if (hits < requiredHits) {
          pendingHits.set(key, hits);
          pendingSeen.add(key);
          continue;
        }
        pendingHits.delete(key);
      }
      /** @type {AlertEntry} */
      const entry = {
        ...issue,
        ...srvMeta,
        key,
        serverId: server.id,
        server: server.name,
        firstSeen: at,
        lastSeen: at,
        remindedAt: at,
      };
      if (muted) entry.muted = true;
      active.set(key, entry);
      events.push({ ...entry, kind: 'open', at });
    }
    const serverPrefix = `${server.id}|`;
    for (const key of [...pendingHits.keys()]) {
      if (key.startsWith(serverPrefix) && !pendingSeen.has(key)) pendingHits.delete(key);
    }
    for (const [key, entry] of active) {
      if (entry.serverId !== server.id || seen.has(key) || unseen(entry)) continue;
      active.delete(key);
      // un problema mai notificato (nato in manutenzione) non va notificato neanche quando si risolve
      events.push({ ...entry, kind: 'resolved', at, muted: muted || Boolean(entry.muted) });
    }
    return record(events);
  }

  /**
   * Problemi critici ancora aperti da più di `hours` ore dall'ultimo avviso (0 = mai).
   * Esclusi quelli presi in carico e quelli delle sedi in manutenzione.
   *
   * @param {number} hours
   * @param {Date} [now]
   * @param {(serverId: string) => boolean} [isMuted]
   */
  function dueReminders(hours, now = new Date(), isMuted = () => false) {
    load();
    if (!hours || inStartupGrace()) return [];
    const limit = now.getTime() - hours * 60 * 60 * 1000;
    const at = now.toISOString();
    const events = [];
    for (const entry of active.values()) {
      if (!REMIND.has(entry.severity) || entry.ackedAt || entry.muted || isMuted(entry.serverId)) continue;
      if (new Date(entry.remindedAt || entry.firstSeen).getTime() > limit) continue;
      entry.remindedAt = at;
      events.push({ ...entry, kind: 'reminder', at });
    }
    if (events.length) scheduleSave();
    return events;
  }

  /**
   * Fine della manutenzione: i problemi nati mentre la sede era silenziata e ancora presenti
   * vengono notificati adesso, come problemi nuovi.
   */
  function releaseMaintenance(isMuted, now = new Date()) {
    load();
    if (inStartupGrace()) return [];
    const at = now.toISOString();
    const events = [];
    for (const entry of active.values()) {
      if (!entry.muted || isMuted(entry.serverId)) continue;
      delete entry.muted;
      entry.remindedAt = at;
      events.push({ ...entry, kind: 'open', at, afterMaintenance: true });
    }
    return record(events);
  }

  /**
   * Problemi attuali di un server con lo stato del relativo avviso (da quando è aperto, presa in carico),
   * più quelli ancora aperti che ora non si possono verificare (sede offline, nodo spento): `unverified`.
   */
  function withAlertState(serverId, issues = []) {
    load();
    const keys = new Set();
    const out = issues.map((issue) => {
      const key = issueKey(serverId, issue);
      keys.add(key);
      const a = active.get(key);
      return a ? { ...issue, key, firstSeen: a.firstSeen, ackedAt: a.ackedAt } : issue;
    });
    for (const a of active.values()) {
      if (a.serverId !== serverId || keys.has(a.key)) continue;
      const { severity, category, message, node, key, firstSeen, ackedAt } = a;
      out.push({ severity, category, message, node, key, firstSeen, ackedAt, unverified: true });
    }
    return out;
  }

  /** Presa in carico: il problema resta aperto ma non manda promemoria. Restituisce false se non esiste. */
  function acknowledge(key, on = true, now = new Date()) {
    load();
    const entry = active.get(key);
    if (!entry) return false;
    if (on) entry.ackedAt = now.toISOString();
    else delete entry.ackedAt;
    scheduleSave();
    return true;
  }

  /** Server eliminato o disattivato: i suoi problemi spariscono senza notifiche. */
  function forgetServer(serverId) {
    load();
    let changed = false;
    for (const [key, entry] of active) if (entry.serverId === serverId) changed = active.delete(key);
    const prefix = `${serverId}|`;
    for (const key of [...pendingHits.keys()]) if (key.startsWith(prefix)) pendingHits.delete(key);
    if (changed) scheduleSave();
  }

  function getActiveIssues() {
    load();
    return [...active.values()];
  }

  /** Registra nella cronologia un evento operativo (es. cambio disco fisico o manutenzione). */
  function recordEvent(event) {
    load();
    return record([{ at: new Date().toISOString(), ...event }]);
  }

  function getHistory() {
    load();
    return history;
  }

  return {
    trackIssues,
    dueReminders,
    releaseMaintenance,
    withAlertState,
    acknowledge,
    forgetServer,
    recordEvent,
    getActiveIssues,
    getHistory,
    inStartupGrace,
  };
}
