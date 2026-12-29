// @ts-check
import crypto from 'node:crypto';

/**
 * Token revocabili a scopo limitato per:
 *  - `wallboard` (`ppw_...`): Modalità TV / NOC a schermo intero, sola lettura, mai scade (o a tempo)
 *  - `readonly`  (`ppr_...`): Accesso tecnico in sola lettura (tutte le sedi oppure una sola sede)
 *
 * Sul disco (settings.json) resta solo l'hash SHA-256 del segreto: il link completo si mostra
 * una sola volta alla creazione. Revocando il token, la sessione TV/Tecnico viene chiusa subito.
 */

const KEY = 'viewerTokens';
const MAX_TOKENS = 30;
const TOKEN_RE = /^pp([wr])_[a-f0-9]{40}$/;
const LAST_USED_THROTTLE_MS = 5 * 60 * 1000;

export class ViewerTokenError extends Error {}

const sha256Hex = (/** @type {string} */ s) => crypto.createHash('sha256').update(s).digest('hex');

function cleanText(raw, max) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, max);
}

/**
 * @typedef {{
 *   id: string,
 *   hash: string,
 *   scope: 'wallboard' | 'readonly',
 *   label: string,
 *   site: string | null,
 *   createdAt: string,
 *   expiresAt: string | null,
 *   lastUsedAt: string | null,
 * }} StoredViewerToken
 */

/**
 * @param {{ settings: { get: (key: string) => any, set: (key: string, value: any) => void }, now?: () => number }} deps
 */
export function createViewerTokens({ settings, now = Date.now }) {
  /** @returns {StoredViewerToken[]} */
  const load = () => {
    const raw = settings.get(KEY);
    return Array.isArray(raw) ? raw : [];
  };

  /** @param {StoredViewerToken[]} items */
  const save = (items) => settings.set(KEY, items);

  const isExpired = (/** @type {StoredViewerToken} */ item, t = now()) =>
    Boolean(item.expiresAt && new Date(item.expiresAt).getTime() <= t);

  const toPublic = (/** @type {StoredViewerToken} */ item) => ({
    id: item.id,
    scope: item.scope,
    label: item.label,
    site: item.site || null,
    createdAt: item.createdAt,
    expiresAt: item.expiresAt || null,
    lastUsedAt: item.lastUsedAt || null,
  });

  /**
   * Crea un nuovo token revocabile (`wallboard` o `readonly`).
   * @param {{ scope?: unknown, label?: unknown, site?: unknown, ttlDays?: unknown }} opts
   */
  function create({ scope = 'wallboard', label = '', site = null, ttlDays = null } = {}) {
    if (scope !== 'wallboard' && scope !== 'readonly')
      throw new ViewerTokenError('Tipo di accesso non valido (wallboard o readonly)');

    const t = now();
    const active = load().filter((x) => !isExpired(x, t));
    if (active.length >= MAX_TOKENS)
      throw new ViewerTokenError(`Limite raggiunto (${MAX_TOKENS} link attivi): revocane uno prima.`);

    /** @type {string | null} */
    let expiresAt = null;
    if (ttlDays !== null && ttlDays !== '' && ttlDays !== 0) {
      const days = Number(ttlDays);
      if (!Number.isFinite(days) || days < 1 || days > 3650)
        throw new ViewerTokenError('Durata non valida (tra 1 e 3650 giorni, oppure senza scadenza)');
      expiresAt = new Date(t + days * 24 * 60 * 60 * 1000).toISOString();
    }

    const cleanLabel =
      cleanText(label, 50) || (scope === 'wallboard' ? 'Monitor TV NOC' : 'Tecnico sola lettura');
    const cleanSite = scope === 'readonly' ? cleanText(site, 60) || null : null;
    const prefix = scope === 'wallboard' ? 'ppw_' : 'ppr_';
    const token = `${prefix}${crypto.randomBytes(20).toString('hex')}`;
    /** @type {StoredViewerToken} */
    const item = {
      id: crypto.randomBytes(8).toString('hex'),
      hash: sha256Hex(token),
      scope,
      label: cleanLabel,
      site: cleanSite,
      createdAt: new Date(t).toISOString(),
      expiresAt,
      lastUsedAt: null,
    };
    save([item, ...active]);
    return { token, item: toPublic(item) };
  }

  /**
   * Verifica un token grezzo e restituisce il suo profilo pubblico se valido e non scaduto.
   * @param {unknown} raw
   * @param {{ expectedScope?: 'wallboard' | 'readonly' }} [opts]
   */
  function verify(raw, { expectedScope } = {}) {
    if (typeof raw !== 'string') return null;
    const m = TOKEN_RE.exec(raw);
    if (!m) return null;
    const prefixScope = m[1] === 'w' ? 'wallboard' : 'readonly';
    if (expectedScope && prefixScope !== expectedScope) return null;

    const candidate = Buffer.from(sha256Hex(raw), 'hex');
    const t = now();
    const items = load();
    for (const item of items) {
      if (item.scope !== prefixScope || isExpired(item, t)) continue;
      const stored = Buffer.from(String(item.hash || ''), 'hex');
      if (stored.length !== candidate.length) continue;
      if (!crypto.timingSafeEqual(stored, candidate)) continue;
      const lastMs = item.lastUsedAt ? Date.parse(item.lastUsedAt) : 0;
      if (!lastMs || t - lastMs >= LAST_USED_THROTTLE_MS) {
        item.lastUsedAt = new Date(t).toISOString();
        save(items.filter((x) => !isExpired(x, t)));
      }
      return toPublic(item);
    }
    return null;
  }

  function list() {
    const t = now();
    return load()
      .filter((x) => !isExpired(x, t))
      .map(toPublic);
  }

  /** @param {string} id */
  function revoke(id) {
    const items = load();
    const next = items.filter((x) => x.id !== id);
    if (next.length === items.length) return false;
    save(next);
    return true;
  }

  return { create, verify, list, revoke };
}
