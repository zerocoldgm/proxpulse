import crypto from 'node:crypto';

/**
 * Chiavi API in sola lettura (`ppk_...`) per integrazioni esterne (Prometheus /metrics,
 * Grafana, Uptime Kuma, script di monitoraggio, CMDB).
 *
 * Come per i link viewer, su disco si salva solo l'hash SHA-256: la chiave intera si vede
 * una sola volta alla creazione e può essere revocata in qualsiasi momento.
 */
const KEY = 'apiKeys';
const MAX_KEYS = 20;
const PREFIX = 'ppk_';
const LAST_USED_THROTTLE_MS = 60 * 1000;

export class ApiKeyError extends Error {}

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function equalHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

export function createApiKeys({ settings }) {
  /** @type {Map<string, number>} */
  const lastTouch = new Map();

  function readRaw() {
    const raw = settings.get(KEY);
    return Array.isArray(raw) ? raw : [];
  }

  function writeRaw(list) {
    settings.set(KEY, list.length ? list : null);
  }

  function pruneExpired(list, now = Date.now()) {
    return list.filter((k) => !k.expiresAt || new Date(k.expiresAt).getTime() > now);
  }

  function list(now = Date.now()) {
    return pruneExpired(readRaw(), now).map(({ hash: _h, ...pub }) => pub);
  }

  function create({ label, ttlDays = null } = {}, now = new Date()) {
    const cleanLabel = String(label || '')
      .trim()
      .slice(0, 60);
    if (!cleanLabel) throw new ApiKeyError('Inserisci un nome per identificare questa chiave API');
    let expiresAt = null;
    if (ttlDays !== null && ttlDays !== '' && ttlDays !== undefined) {
      const days = Number(ttlDays);
      if (!Number.isInteger(days) || days < 1 || days > 3650) {
        throw new ApiKeyError('Durata non valida (scegli tra 1 giorno e 10 anni, oppure senza scadenza)');
      }
      expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
    }
    const existing = pruneExpired(readRaw(), now.getTime());
    if (existing.length >= MAX_KEYS) {
      throw new ApiKeyError(
        `Limite massimo di ${MAX_KEYS} chiavi API raggiunto: revoca una chiave inutilizzata`,
      );
    }
    const rawKey = `${PREFIX}${crypto.randomBytes(20).toString('hex')}`;
    const entry = {
      id: crypto.randomUUID(),
      label: cleanLabel,
      prefix: `${rawKey.slice(0, 10)}…`,
      hash: sha256(rawKey),
      createdAt: now.toISOString(),
      expiresAt,
      lastUsedAt: null,
    };
    writeRaw([...existing, entry]);
    const { hash: _h, ...pub } = entry;
    return { key: rawKey, item: pub };
  }

  function revoke(id) {
    const existing = readRaw();
    const next = existing.filter((k) => k.id !== id);
    if (next.length === existing.length) return false;
    lastTouch.delete(id);
    writeRaw(next);
    return true;
  }

  function verify(rawKey, now = Date.now()) {
    if (
      typeof rawKey !== 'string' ||
      !rawKey.startsWith(PREFIX) ||
      rawKey.length < 36 ||
      rawKey.length > 96
    ) {
      return null;
    }
    const h = sha256(rawKey);
    const listAll = readRaw();
    let found = null;
    for (const item of listAll) {
      if (item.expiresAt && new Date(item.expiresAt).getTime() <= now) continue;
      if (equalHex(item.hash, h)) found = item;
    }
    if (!found) return null;
    const prevTouch = lastTouch.get(found.id) || 0;
    if (now - prevTouch >= LAST_USED_THROTTLE_MS) {
      lastTouch.set(found.id, now);
      const updated = listAll.map((item) =>
        item.id === found.id ? { ...item, lastUsedAt: new Date(now).toISOString() } : item,
      );
      writeRaw(updated);
    }
    return { id: found.id, label: found.label, expiresAt: found.expiresAt };
  }

  return { list, create, revoke, verify };
}
