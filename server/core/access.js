// @ts-check
import crypto from 'node:crypto';
import { parseAllowList } from '../security/allow-ips.js';
import { clientKey } from '../security/rate-limit.js';

const KEY = 'panelAccess';
const MAX_ENTRIES = 30;

/** Errore da mostrare a chi sta modificando gli indirizzi ammessi. */
export class AccessError extends Error {}

const sha256 = (/** @type {string} */ text) => crypto.createHash('sha256').update(text).digest();

/**
 * Chi può aprire il pannello (white list): gli indirizzi scelti alla prima installazione e dal
 * pannello, più quelli fissi di ADMIN_ALLOW_IPS.
 * Senza nessun indirizzo non c'è limite. Il link di emergenza permette a chi ha anche la password di
 * aggiungere l'indirizzo da cui si trova quando è rimasto fuori; se ne conserva solo l'impronta.
 * Tutto sta in settings.json: riguarda questa installazione e non entra nei backup.
 *
 * @param {object} deps
 * @param {{ get: (key: string) => any, set: (key: string, value: any) => void }} deps.settings
 * @param {ReturnType<typeof parseAllowList>} [deps.fixed]  indirizzi di ADMIN_ALLOW_IPS
 */
export function createAccess({ settings, fixed = null }) {
  const fixedEntries = fixed?.entries ?? [];
  /** @returns {{ entries: string[], recovery: { hash: string, createdAt: string } | null }} */
  const saved = () => ({ entries: [], recovery: null, ...settings.get(KEY) });
  const listOf = (/** @type {string[]} */ entries) => parseAllowList([...fixedEntries, ...entries].join(','));
  // un elenco salvato non valido (file modificato a mano) ferma l'avvio, come per ADMIN_ALLOW_IPS
  let list = listOf(saved().entries);

  function save(/** @type {Partial<ReturnType<typeof saved>>} */ change) {
    const next = { ...saved(), ...change };
    settings.set(KEY, next);
    list = listOf(next.entries);
  }
  const allows = (/** @type {unknown} */ ip) => !list || list.allows(ip);

  return {
    /** Vero se da questo indirizzo si può aprire il pannello. */
    allows,

    /** Stato da mostrare nel pannello a chi è collegato dall'indirizzo `ip`. */
    describe(/** @type {unknown} */ ip) {
      const { entries, recovery } = saved();
      return {
        restricted: Boolean(list),
        /** voce da aggiungere per l'indirizzo di chi guarda (di un IPv6 la rete /64) */
        mine: clientKey(ip),
        fixed: fixedEntries,
        entries,
        recovery: recovery && { createdAt: recovery.createdAt },
      };
    },

    /**
     * Sostituisce gli indirizzi scelti dal pannello. Con `from` (l'indirizzo di chi sta salvando)
     * rifiuta un elenco che lo lascerebbe fuori.
     * @param {unknown} entries
     * @param {{ from?: unknown }} [options]
     */
    setEntries(entries, { from } = {}) {
      if (!Array.isArray(entries) || entries.some((e) => typeof e !== 'string'))
        throw new AccessError('Elenco degli indirizzi non valido');
      const wanted = [...new Set(entries.map((e) => e.trim()).filter(Boolean))];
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
      save({ entries: wanted });
    },

    /** Aggiunge l'indirizzo `ip` (di un IPv6 la rete /64) se non è già ammesso. */
    allow(/** @type {unknown} */ ip) {
      if (allows(ip)) return;
      // il più vecchio lascia il posto: chi usa il link di emergenza non resta fuori per l'elenco pieno
      save({ entries: [...saved().entries, clientKey(ip)].slice(-MAX_ENTRIES) });
    },

    /** Crea (o sostituisce) il link di emergenza e ne restituisce il codice: non si può rileggere dopo. */
    createRecovery() {
      const token = crypto.randomBytes(32).toString('base64url');
      save({ recovery: { hash: sha256(token).toString('hex'), createdAt: new Date().toISOString() } });
      return token;
    },

    revokeRecovery() {
      save({ recovery: null });
    },

    /** Vero se `token` è il codice del link di emergenza attivo. */
    isRecoveryToken(/** @type {unknown} */ token) {
      const { recovery } = saved();
      if (!recovery || typeof token !== 'string' || token.length > 100) return false;
      return crypto.timingSafeEqual(sha256(token), Buffer.from(recovery.hash, 'hex'));
    },
  };
}
