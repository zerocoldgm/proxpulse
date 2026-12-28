import crypto from 'node:crypto';

/** Ricava un nome leggibile del dispositivo/browser dallo User-Agent senza salvare stringhe lunghe. */
export function describeDevice(ua = '') {
  const s = String(ua || '');
  if (!s) return 'Browser';
  let browser = 'Browser';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';
  else if (/Chrome\/|CriOS\//i.test(s)) browser = 'Chrome';
  else if (/Safari\//i.test(s)) browser = 'Safari';

  let os = '';
  if (/iPhone/i.test(s)) os = 'iPhone';
  else if (/iPad/i.test(s)) os = 'iPad';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/Windows/i.test(s)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(s)) os = 'macOS';
  else if (/Linux/i.test(s)) os = 'Linux';

  return os ? `${browser} · ${os}` : browser;
}

/**
 * Sessioni lato server: l'ID nel cookie è un valore casuale da 256 bit, senza dati dentro.
 * Ogni sessione ha anche un `publicId` separato (non segreto) per poterla vedere e revocare dalla
 * pagina Sicurezza senza mai esporre l'ID di sessione.
 */
export function createSessionStore({ absoluteMs, idleMs }) {
  const sessions = new Map();

  const prune = (now = Date.now()) => {
    for (const [id, s] of sessions) if (s.expiresAt < now || s.lastSeen + idleMs < now) sessions.delete(id);
  };

  const sweep = setInterval(() => prune(), 60 * 1000);
  sweep.unref();

  return {
    create(meta = {}) {
      const id = crypto.randomBytes(32).toString('base64url');
      const publicId = crypto.randomBytes(6).toString('hex');
      const now = Date.now();
      sessions.set(id, {
        publicId,
        ip: meta.ip || '',
        device: meta.device || describeDevice(meta.userAgent),
        createdAt: now,
        lastSeen: now,
        expiresAt: now + absoluteMs,
      });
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
    /** Elenco delle sessioni attive (senza mai esporre gli ID segreti dei cookie). */
    list(currentId) {
      prune();
      return [...sessions.entries()]
        .map(([id, s]) => ({
          id: s.publicId,
          ip: s.ip,
          device: s.device,
          createdAt: new Date(s.createdAt).toISOString(),
          lastSeen: new Date(s.lastSeen).toISOString(),
          current: Boolean(currentId && id === currentId),
        }))
        .sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeen.localeCompare(a.lastSeen));
    },
    /** Termina una sessione specifica tramite il suo `publicId`. */
    revokeByPublicId(publicId) {
      for (const [id, s] of sessions) {
        if (s.publicId === publicId) {
          sessions.delete(id);
          return true;
        }
      }
      return false;
    },
    /** Disconnette tutti i dispositivi eccetto la sessione corrente. */
    revokeOthers(currentId) {
      let count = 0;
      for (const id of [...sessions.keys()]) {
        if (id !== currentId) {
          sessions.delete(id);
          count++;
        }
      }
      return count;
    },
  };
}
