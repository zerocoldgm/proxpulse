import crypto from 'node:crypto';

/**
 * Sessioni lato server: l'ID nel cookie è un valore casuale da 256 bit, senza dati dentro.
 * Logout e scadenza invalidano davvero la sessione; un riavvio disconnette tutti.
 */
export function createSessionStore({ absoluteMs, idleMs }) {
  const sessions = new Map();

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [id, s] of sessions) if (s.expiresAt < now || s.lastSeen + idleMs < now) sessions.delete(id);
  }, 60 * 1000);
  sweep.unref();

  return {
    create(meta = {}) {
      const id = crypto.randomBytes(32).toString('base64url');
      const now = Date.now();
      sessions.set(id, { ...meta, createdAt: now, lastSeen: now, expiresAt: now + absoluteMs });
      return id;
    },
    /** Valida e rinnova (scadenza per inattività). */
    touch(id) {
      if (typeof id !== 'string' || id.length > 100) return null;
      const s = sessions.get(id);
      if (!s) return null;
      const now = Date.now();
      if (s.expiresAt < now || s.lastSeen + idleMs < now) {
        sessions.delete(id);
        return null;
      }
      s.lastSeen = now;
      return s;
    },
    destroy(id) {
      sessions.delete(id);
    },
    destroyAll() {
      sessions.clear();
    },
    get size() {
      return sessions.size;
    },
  };
}
