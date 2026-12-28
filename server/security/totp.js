// @ts-check
import crypto from 'node:crypto';

/**
 * Autenticazione a 2 fattori TOTP (RFC 6238, HMAC-SHA1, 6 cifre, finestra 30s) compatibile con
 * Google Authenticator, Microsoft Authenticator, Authy, Bitwarden e 1Password. Zero dipendenze esterne.
 */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // senza 0/O/1/I per evitare errori di lettura
const STEP_SEC = 30;

/** Codifica un Buffer in Base32 RFC 4648 (senza padding). */
export function base32Encode(/** @type {Buffer} */ buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Decodifica una stringa Base32 RFC 4648 in Buffer. */
export function base32Decode(/** @type {string} */ str) {
  const clean = String(str || '')
    .toUpperCase()
    .replace(/[\s=-]+/g, '');
  let bits = 0;
  let value = 0;
  /** @type {number[]} */
  const out = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error('Segreto Base32 non valido');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Genera un segreto casuale da 160 bit in Base32 (32 caratteri). */
export function generateSecret() {
  return base32Encode(crypto.randomBytes(20));
}

/** Calcola il codice TOTP a 6 cifre per uno specifico contatore `counter`. */
export function hotpCode(/** @type {Buffer} */ key, /** @type {number} */ counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

/** Codice TOTP a 6 cifre per l'istante `timeMs` (default adesso). */
export function totpCode(/** @type {string} */ secret, timeMs = Date.now()) {
  const step = Math.floor(timeMs / 1000 / STEP_SEC);
  return hotpCode(base32Decode(secret), step);
}

/**
 * Verifica un codice TOTP a 6 cifre con tolleranza ±`window` passi (default ±30s).
 * Restituisce il numero di passo (`step`) se valido, altrimenti `null`.
 * Con `lastStep` impedisce il riutilizzo dello stesso codice nella stessa finestra temporale.
 */
export function verifyTotp(
  /** @type {string} */ secret,
  /** @type {unknown} */ rawCode,
  { now = Date.now(), window = 1, lastStep = -1 } = {},
) {
  if (typeof rawCode !== 'string') return null;
  const code = rawCode.replace(/[\s-]+/g, '');
  if (!/^\d{6}$/.test(code)) return null;
  const key = base32Decode(secret);
  const current = Math.floor(now / 1000 / STEP_SEC);
  const candidate = Buffer.from(code, 'utf8');
  for (let delta = -window; delta <= window; delta++) {
    const step = current + delta;
    if (step <= lastStep || step < 0) continue;
    const expected = Buffer.from(hotpCode(key, step), 'utf8');
    if (crypto.timingSafeEqual(candidate, expected)) return step;
  }
  return null;
}

/** URI standard `otpauth://` per QR code delle app Authenticator. */
export function otpauthUri({ secret, issuer = 'ProxPulse', account = 'admin' }) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: String(STEP_SEC),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** Genera `count` codici di recupero leggibili (es. `K7M9-P2Q4W`). */
export function generateRecoveryCodes(count = 8) {
  const codes = [];
  for (let i = 0; i < count; i++) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (const b of bytes) raw += RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length];
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }
  return codes;
}

/** Normalizza un codice di recupero inserito dall'utente prima dell'hash. */
export function normalizeRecoveryCode(/** @type {unknown} */ raw) {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
