/**
 * Storico SLA & Uptime (30g / 90g) calcolato interamente sul server centrale (0% carico sugli agent).
 * Salva per ogni server contatori giornalieri compatti in data/sla.json (max 90 giorni).
 */
const DAY_MS = 24 * 3600 * 1000;
const SLOT_MS = 5 * 60 * 1000; // al massimo 1 campione ogni 5 minuti per server
const KEEP_DAYS = 90;

function dayKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function createSla({ store }) {
  const doc = store.document({
    file: 'sla.json',
    delayMs: 5000,
    initial: () => ({}),
  });
  const lastSlot = new Map();
  /** Cache per server del riepilogo SLA (invalidata su record/seed/forget o al cambio giorno UTC). */
  const summaryCache = new Map();

  function prune(daysMap, nowMs) {
    const cutoff = dayKey(nowMs - KEEP_DAYS * DAY_MS);
    for (const k of Object.keys(daysMap)) {
      if (k < cutoff) delete daysMap[k];
    }
  }

  /** Registra lo stato di raggiungibilità corrente di un server (al massimo ogni 5 min). */
  function record(serverId, snap, nowMs = Date.now()) {
    if (!serverId || !snap || snap.pending || snap.awaitingAgent || snap.enabled === false) return;
    const slot = Math.floor(nowMs / SLOT_MS);
    if (lastSlot.get(serverId) === slot) return;
    lastSlot.set(serverId, slot);

    const all = doc.get();
    const days = (all[serverId] ??= {});
    const k = dayKey(nowMs);
    const bucket = (days[k] ??= { ok: 0, deg: 0, off: 0 });
    if (!snap.reachable) bucket.off++;
    else if (snap.status === 'critical' || snap.status === 'warning') bucket.deg++;
    else bucket.ok++;
    prune(days, nowMs);
    summaryCache.delete(serverId);
    doc.changed();
  }

  /** Calcola Uptime % 30g/90g e le 30 barre giornaliere stile Statuspage (con cache per giorno). */
  function summary(serverId, nowMs = Date.now()) {
    const today = dayKey(nowMs);
    const hit = summaryCache.get(serverId);
    if (hit && hit.day === today) return hit.value;
    const days = doc.get()[serverId] || {};
    const calcWindow = (numDays) => {
      let up = 0;
      let total = 0;
      for (let i = numDays - 1; i >= 0; i--) {
        const b = days[dayKey(nowMs - i * DAY_MS)];
        if (!b) continue;
        const n = (b.ok || 0) + (b.deg || 0) + (b.off || 0);
        up += (b.ok || 0) + (b.deg || 0);
        total += n;
      }
      return total ? Number(((up / total) * 100).toFixed(2)) : null;
    };

    const days30 = [];
    for (let i = 29; i >= 0; i--) {
      const k = dayKey(nowMs - i * DAY_MS);
      const b = days[k];
      if (!b) {
        days30.push({ day: k, status: 'empty', uptimePct: null });
        continue;
      }
      const ok = b.ok || 0;
      const deg = b.deg || 0;
      const off = b.off || 0;
      const total = ok + deg + off;
      const uptimePct = total ? Number((((ok + deg) / total) * 100).toFixed(1)) : null;
      const status =
        off > 0 && off / total >= 0.05
          ? 'offline'
          : off > 0 || deg > ok
            ? 'degraded'
            : deg > 0
              ? 'warning'
              : 'ok';
      days30.push({ day: k, status, uptimePct });
    }

    const result = {
      uptime30d: calcWindow(30),
      uptime90d: calcWindow(90),
      days30,
    };
    summaryCache.set(serverId, { day: today, value: result });
    return result;
  }

  /** Rimuove lo storico SLA quando un server viene eliminato. */
  function forget(serverId) {
    lastSlot.delete(serverId);
    summaryCache.delete(serverId);
    const all = doc.get();
    if (serverId in all) {
      delete all[serverId];
      doc.changed();
    }
  }

  /** Pre-popola lo storico SLA (usato solo dalla modalità demo o test). */
  function seed(serverId, dayEntries) {
    const all = doc.get();
    all[serverId] = { ...dayEntries };
    summaryCache.delete(serverId);
    doc.changed();
  }

  return { record, summary, forget, seed };
}
