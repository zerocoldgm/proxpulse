// @ts-check
import crypto from 'node:crypto';
import {
  generateRecoveryCodes,
  generateSecret,
  normalizeRecoveryCode,
  otpauthUri,
  verifyTotp,
} from '../security/totp.js';

const KEY = 'twoFactor';
const TRUST_TTL_MS = 30 * 24 * 3600 * 1000;

const sha256Hex = (/** @type {string} */ value) => crypto.createHash('sha256').update(value).digest('hex');

/**
 * Gestione 2FA TOTP (Google Authenticator / Authy / 1Password) + codici di recupero monouso +
 * dispositivi fidati (cookie firmato HMAC valido 30 giorni).
 * Il segreto TOTP è cifrato su disco con la chiave dell'installazione; in fase di attivazione resta
 * in memoria finché l'utente non dimostra di generare un codice valido (impossibile chiudersi fuori).
 *
 * @param {{ settings: { get: (k: string) => any, set: (k: string, v: any) => void }, crypto: { encrypt: (s: string) => string, decrypt: (s: string) => string } }} deps
 */
export function createTwoFactor({ settings, crypto: box }) {
  /** @type {{ secret: string, createdAt: number } | null} */
  let pending = null;

  const load = () => settings.get(KEY) || null;
  const isEnabled = () => Boolean(load()?.secretEnc);

  /** Stato sicuro da mostrare nella pagina Sicurezza (nessun segreto esposto). */
  function status() {
    const state = load();
    if (!state?.secretEnc) return { enabled: false, enabledAt: null, recoveryLeft: 0 };
    return {
      enabled: true,
      enabledAt: state.enabledAt || null,
      recoveryLeft: Array.isArray(state.recoveryHashes) ? state.recoveryHashes.length : 0,
    };
  }

  /** Avvia la configurazione: genera un segreto temporaneo in memoria + URI per il QR code. */
  function beginSetup(account = 'admin') {
    const secret = generateSecret();
    pending = { secret, createdAt: Date.now() };
    return {
      secret,
      uri: otpauthUri({ secret, issuer: 'ProxPulse', account }),
    };
  }

  /** Conferma il primo codice a 6 cifre, attiva il 2FA e restituisce gli 8 codici di recupero (visibili una sola volta). */
  function confirmSetup(/** @type {unknown} */ code) {
    if (!pending || Date.now() - pending.createdAt > 15 * 60 * 1000) {
      pending = null;
      return { ok: false, error: 'Configurazione scaduta: genera un nuovo QR code e riprova.' };
    }
    const step = verifyTotp(pending.secret, code);
    if (step === null) {
      return { ok: false, error: 'Codice a 6 cifre non valido: controlla l’orario del telefono e riprova.' };
    }
    const recoveryCodes = generateRecoveryCodes(8);
    const generation = crypto.randomBytes(16).toString('hex');
    settings.set(KEY, {
      secretEnc: box.encrypt(pending.secret),
      enabledAt: new Date().toISOString(),
      recoveryHashes: recoveryCodes.map((c) => sha256Hex(normalizeRecoveryCode(c))),
      lastStep: step,
      generation,
    });
    pending = null;
    return { ok: true, recoveryCodes };
  }

  function disable() {
    pending = null;
    settings.set(KEY, null);
  }

  /** Rigenera i codici di recupero (quelli precedenti smettono di valere). */
  function regenerateRecoveryCodes() {
    const state = load();
    if (!state?.secretEnc) return null;
    const recoveryCodes = generateRecoveryCodes(8);
    settings.set(KEY, {
      ...state,
      recoveryHashes: recoveryCodes.map((c) => sha256Hex(normalizeRecoveryCode(c))),
    });
    return recoveryCodes;
  }

  /** Revoca tutti i dispositivi ricordati per 30 giorni cambiando la generation HMAC. */
  function revokeTrustedDevices() {
    const state = load();
    if (!state?.secretEnc) return false;
    settings.set(KEY, { ...state, generation: crypto.randomBytes(16).toString('hex') });
    return true;
  }

  /**
   * Verifica un codice TOTP a 6 cifre oppure un codice di recupero monouso.
   * Restituisce `{ ok: true, usedRecovery?: boolean }` oppure `{ ok: false }`.
   */
  function verify(/** @type {unknown} */ code, now = Date.now()) {
    const state = load();
    if (!state?.secretEnc) return { ok: true };
    const secret = box.decrypt(state.secretEnc);
    const step = verifyTotp(secret, code, { now, lastStep: state.lastStep ?? -1 });
    if (step !== null) {
      settings.set(KEY, { ...state, lastStep: step });
      return { ok: true, usedRecovery: false };
    }
    const norm = normalizeRecoveryCode(code);
    if (norm.length >= 8 && Array.isArray(state.recoveryHashes)) {
      const hash = sha256Hex(norm);
      const idx = state.recoveryHashes.findIndex(
        (h) =>
          h.length === hash.length && crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(hash, 'hex')),
      );
      if (idx >= 0) {
        const nextHashes = state.recoveryHashes.filter((_, i) => i !== idx);
        settings.set(KEY, { ...state, recoveryHashes: nextHashes });
        return { ok: true, usedRecovery: true };
      }
    }
    return { ok: false };
  }

  /** Crea un token firmato per il cookie "Ricorda questo dispositivo per 30 giorni". */
  function issueTrustToken(now = Date.now()) {
    const state = load();
    if (!state?.secretEnc || !state.generation) return null;
    const exp = String(now + TRUST_TTL_MS);
    const key = box.decrypt(state.secretEnc) + '|' + state.generation;
    const sig = crypto.createHmac('sha256', key).update(exp).digest('base64url');
    return `${exp}.${sig}`;
  }

  /** Controlla che il cookie di dispositivo fidato sia integro, non scaduto e della generation attuale. */
  function verifyTrustToken(/** @type {unknown} */ token, now = Date.now()) {
    const state = load();
    if (!state?.secretEnc || !state.generation || typeof token !== 'string') return false;
    const [exp, sig, ...rest] = token.split('.');
    if (!exp || !sig || rest.length || !/^\d{10,16}$/.test(exp)) return false;
    if (Number(exp) <= now) return false;
    const key = box.decrypt(state.secretEnc) + '|' + state.generation;
    const expected = crypto.createHmac('sha256', key).update(exp).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  return {
    isEnabled,
    status,
    beginSetup,
    confirmSetup,
    disable,
    regenerateRecoveryCodes,
    revokeTrustedDevices,
    verify,
    issueTrustToken,
    verifyTrustToken,
    trustTtlSec: Math.floor(TRUST_TTL_MS / 1000),
  };
}
