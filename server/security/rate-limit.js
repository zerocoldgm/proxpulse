import net from 'node:net';

/**
 * Chiave con cui contare i tentativi di un client. Un indirizzo IPv4 vale per sé; di un IPv6 conta
 * la rete /64, perché chi ne ha una può cambiare indirizzo a ogni richiesta.
 */
export function clientKey(ip) {
  const addr = String(ip || '').replace(/^::ffff:(?=\d+\.)/i, '');
  if (!net.isIPv6(addr)) return addr;
  const [head, tail = ''] = addr.split('%')[0].split('::');
  const first = head ? head.split(':') : [];
  const last = tail ? tail.split(':') : [];
  const groups = [...first, ...Array(Math.max(0, 8 - first.length - last.length)).fill('0'), ...last];
  return `${groups
    .slice(0, 4)
    .map((g) => parseInt(g, 16).toString(16))
    .join(':')}::/64`;
}

const MAX_TRACKED_KEYS = 10_000;

function trimOldest(map, maxSize = MAX_TRACKED_KEYS) {
  while (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/**
 * Limitatore di tentativi falliti: dopo `max` errori in `windowMs` la chiave è bloccata per `blockMs`.
 * Usato per il login, per il 2FA e per i token agent errati. Mantiene dimensione massima limitata.
 */
export function createFailureLimiter({ max, windowMs, blockMs, maxEntries = MAX_TRACKED_KEYS }) {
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
        if (!e) trimOldest(entries, maxEntries);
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
export function createThrottle(intervalMs, { maxEntries = MAX_TRACKED_KEYS } = {}) {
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
      if (!last.has(key)) trimOldest(last, maxEntries);
      last.set(key, now);
      return true;
    },
  };
}
