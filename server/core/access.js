// @ts-check
import crypto from 'node:crypto';
import { parseAllowList } from '../security/allow-ips.js';
import { clientKey } from '../security/rate-limit.js';

const KEY = 'panelAccess';
const MAX_ENTRIES = 30;
const MAX_LABEL = 40;

/** Errore da mostrare a chi sta modificando gli indirizzi ammessi. */
export class AccessError extends Error {}

/**
 * @typedef {{ ip: string, label: string, expiresAt: string | null }} AccessItem
 */

const sha256 = (/** @type {string} */ text) => crypto.createHash('sha256').update(text).digest();

function cleanLabel(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, MAX_LABEL);
}

function cleanExpiry(raw) {
  if (!raw) return null;
  const ms = new Date(String(raw)).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** Normalizza sia il vecchio formato (`string[]`) sia il nuovo formato (`AccessItem[]`). */
function normalizeItems(raw) {
  if (!Array.isArray(raw)) return [];
  /** @type {AccessItem[]} */
  const out = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const ip = item.trim();
      if (ip) out.push({ ip, label: '', expiresAt: null });
    } else if (item && typeof item === 'object' && typeof item.ip === 'string') {
      const ip = item.ip.trim();
      if (ip)
        out.push({
          ip,
          label: cleanLabel(item.label),
          expiresAt: cleanExpiry(item.expiresAt),
        });
    }
  }
  return out;
}

/**
 * Chi può aprire il pannello (white list): gli indirizzi scelti alla prima installazione e dal
 * pannello (con etichetta opzionale e scadenza automatica per gli accessi mobili 4G), più quelli
 * fissi di ADMIN_ALLOW_IPS.
 * Senza nessun indirizzo non c'è limite. Il link di sblocco mobile permette a chi ha la password
 * (e il 2FA se attivo) di autorizzare la connessione corrente per 4h, 24h o in modo permanente.
 * Tutto sta in settings.json: riguarda questa installazione e non entra nei backup.
 *
 * @param {object} deps
 * @param {{ get: (key: string) => any, set: (key: string, value: any) => void }} deps.settings
 * @param {ReturnType<typeof parseAllowList>} [deps.fixed]  indirizzi di ADMIN_ALLOW_IPS
 */
export function createAccess({ settings, fixed = null }) {
  const fixedEntries = fixed?.entries ?? [];

  /** @returns {{ items: AccessItem[], recovery: { hash: string, createdAt: string } | null }} */
  const saved = () => {
    const raw = settings.get(KEY) || {};
    return {
      items: normalizeItems(raw.entries),
      recovery: raw.recovery || null,
    };
  };

  /** @param {AccessItem[]} items @param {number} [now] */
  const activeOf = (items, now = Date.now()) =>
    items.filter((x) => !x.expiresAt || new Date(x.expiresAt).getTime() > now);

  /** @param {AccessItem[]} items */
  const listOf = (items) => parseAllowList([...fixedEntries, ...items.map((x) => x.ip)].join(','));

  /** @type {ReturnType<typeof parseAllowList>} */
  let list = null;
  let nextExpiryMs = Infinity;
  let initialized = false;

  function compile(items, now = Date.now()) {
    const active = activeOf(items, now);
    list = listOf(active);
    nextExpiryMs = active.reduce((min, x) => {
      if (!x.expiresAt) return min;
      const ms = new Date(x.expiresAt).getTime();
      return ms < min ? ms : min;
    }, Infinity);
    initialized = true;
    return active;
  }

  function save(
    /** @type {{ items?: AccessItem[], recovery?: { hash: string, createdAt: string } | null }} */ change,
  ) {
    const cur = saved();
    const nextItems = change.items ?? cur.items;
    const nextRecovery = 'recovery' in change ? change.recovery : cur.recovery;
    const active = compile(nextItems);
    settings.set(KEY, { entries: active, recovery: nextRecovery });
  }

  // Lazy load: non legge settings.json dentro createServices() così store.open() e backup restore CLI
  // funzionano anche se settings.json è corrotto.
  function ensureFresh(now = Date.now()) {
    if (!initialized) {
      compile(saved().items, now);
      return;
    }
    if (now < nextExpiryMs) return;
    const cur = saved();
    const active = compile(cur.items, now);
    if (active.length !== cur.items.length) {
      settings.set(KEY, { entries: active, recovery: cur.recovery });
    }
  }

  const allows = (/** @type {unknown} */ ip, now = Date.now()) => {
    ensureFresh(now);
    return !list || list.allows(ip);
  };

  return {
    /** Vero se da questo indirizzo si può aprire il pannello. */
    allows,

    /** Stato da mostrare nel pannello a chi è collegato dall'indirizzo `ip`. */
    describe(/** @type {unknown} */ ip, now = Date.now()) {
      ensureFresh(now);
      const { items, recovery } = saved();
      const active = activeOf(items, now);
      return {
        restricted: Boolean(list),
        /** voce da aggiungere per l'indirizzo di chi guarda (di un IPv6 la rete /64) */
        mine: clientKey(ip),
        fixed: fixedEntries,
        entries: active.map((x) => x.ip),
        items: [
          ...fixedEntries.map((addr) => ({ ip: addr, label: 'Fisso (.env)', expiresAt: null, fixed: true })),
          ...active.map((x) => ({ ip: x.ip, label: x.label, expiresAt: x.expiresAt, fixed: false })),
        ],
        recovery: recovery && { createdAt: recovery.createdAt },
      };
    },

    /**
     * Sostituisce gli indirizzi scelti dal pannello. Accetta sia stringhe (`["1.2.3.4"]`) sia
     * oggetti (`[{ ip, label, expiresAt }]`). Con `from` rifiuta un elenco che lascerebbe fuori chi salva.
     * @param {unknown} entries
     * @param {{ from?: unknown }} [options]
     */
    setEntries(entries, { from } = {}) {
      if (
        !Array.isArray(entries) ||
        entries.some(
          (e) => typeof e !== 'string' && !(e && typeof e === 'object' && typeof e.ip === 'string'),
        )
      )
        throw new AccessError('Elenco degli indirizzi non valido');

      const now = Date.now();
      /** @type {Map<string, AccessItem>} */
      const dedup = new Map();
      for (const item of normalizeItems(entries)) {
        if (item.expiresAt && new Date(item.expiresAt).getTime() <= now) continue;
        dedup.set(item.ip, item);
      }
      const wanted = [...dedup.values()];
      if (wanted.length > MAX_ENTRIES) throw new AccessError(`Al massimo ${MAX_ENTRIES} indirizzi`);
      let next;
      try {
        next = listOf(wanted);
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        throw new AccessError(text.replace(/^ADMIN_ALLOW_IPS: /, ''));
      }
      if (from !== undefined && next && !next.allows(from))
        throw new AccessError(
          `Così resteresti fuori: nell'elenco manca l'indirizzo da cui sei collegato (${clientKey(from)})`,
        );
      save({ items: wanted });
    },

    /**
     * Aggiunge (o aggiorna durata/etichetta di) `ip` (di un IPv6 la rete /64).
     * Con `ttlHours > 0` l'accesso è temporaneo e si rimuove automaticamente allo scadere.
     * @param {unknown} ip
     * @param {{ label?: string, ttlHours?: number | null, now?: number }} [opts]
     */
    allow(ip, { label = 'Accesso mobile', ttlHours = null, now = Date.now() } = {}) {
      const key = clientKey(ip);
      if (fixed?.allows(ip)) return;
      const hours = Number(ttlHours);
      const expiresAt =
        Number.isFinite(hours) && hours > 0 ? new Date(now + hours * 3600 * 1000).toISOString() : null;
      const clean = cleanLabel(label) || (expiresAt ? 'Accesso mobile' : '');
      const cur = activeOf(saved().items, now);
      const existingIdx = cur.findIndex((x) => x.ip === key);
      if (existingIdx >= 0) {
        const next = [...cur];
        next[existingIdx] = {
          ip: key,
          label: clean || next[existingIdx].label,
          expiresAt,
        };
        save({ items: next });
        return;
      }
      if (allows(ip, now)) return;
      // il più vecchio lascia il posto: chi usa lo sblocco mobile non resta fuori per l'elenco pieno
      save({ items: [...cur, { ip: key, label: clean, expiresAt }].slice(-MAX_ENTRIES) });
    },

    /** Crea (o sostituisce) il link di sblocco mobile e ne restituisce il codice: non si può rileggere dopo. */
    createRecovery() {
      const token = crypto.randomBytes(32).toString('base64url');
      save({ recovery: { hash: sha256(token).toString('hex'), createdAt: new Date().toISOString() } });
      return token;
    },

    revokeRecovery() {
      save({ recovery: null });
    },

    /** Vero se `token` è il codice del link di sblocco attivo. */
    isRecoveryToken(/** @type {unknown} */ token) {
      const { recovery } = saved();
      if (!recovery || typeof token !== 'string' || token.length > 100) return false;
      return crypto.timingSafeEqual(sha256(token), Buffer.from(recovery.hash, 'hex'));
    },
  };
}
