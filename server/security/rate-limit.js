/**
 * Limitatore di tentativi falliti: dopo `max` errori in `windowMs` la chiave è bloccata per `blockMs`.
 * Usato per login (per IP e globale) e per token agent errati.
 */
export function createFailureLimiter({ max, windowMs, blockMs }) {
  const entries = new Map();

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, e] of entries)
      if (e.blockedUntil < now && e.windowStart + windowMs < now) entries.delete(k);
  }, 60 * 1000);
  sweep.unref();

  return {
    /** Millisecondi di blocco residui (0 = può riprovare). */
    blockedFor(key) {
      const e = entries.get(key);
      return e ? Math.max(0, e.blockedUntil - Date.now()) : 0;
    },
    fail(key) {
      const now = Date.now();
      let e = entries.get(key);
      if (!e || e.windowStart + windowMs < now) {
        e = { count: 0, windowStart: now, blockedUntil: 0 };
        entries.set(key, e);
      }
      e.count++;
      if (e.count >= max) e.blockedUntil = now + blockMs;
    },
    reset(key) {
      entries.delete(key);
    },
  };
}

/** Limite di frequenza semplice: al massimo una richiesta ogni `intervalMs` per chiave. */
export function createThrottle(intervalMs) {
  const last = new Map();
  const sweep = setInterval(() => {
    const limit = Date.now() - intervalMs * 10;
    for (const [k, t] of last) if (t < limit) last.delete(k);
  }, 60 * 1000);
  sweep.unref();
  return {
    allow(key) {
      const now = Date.now();
      if (now - (last.get(key) || 0) < intervalMs) return false;
      last.set(key, now);
      return true;
    },
  };
}
