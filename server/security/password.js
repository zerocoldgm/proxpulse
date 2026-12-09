import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const PARAMS = { N: 2 ** 15, r: 8, p: 1 };
const KEYLEN = 64;
const MAXMEM = 128 * PARAMS.N * PARAMS.r * 2;

/**
 * Formato: scrypt:N:r:p:salt:hash (base64url). Niente caratteri "$" così il valore
 * si può mettere nel file .env senza problemi di interpolazione di Docker Compose.
 */
export async function hashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(String(plain).normalize('NFKC'), salt, KEYLEN, { ...PARAMS, maxmem: MAXMEM });
  return [
    'scrypt',
    PARAMS.N,
    PARAMS.r,
    PARAMS.p,
    salt.toString('base64url'),
    hash.toString('base64url'),
  ].join(':');
}

export function isPasswordHash(value) {
  return /^scrypt:\d+:\d+:\d+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/.test(value || '');
}

export async function verifyPassword(plain, stored) {
  if (!isPasswordHash(stored)) return false;
  const [, N, r, p, salt, hash] = stored.split(':');
  const expected = Buffer.from(hash, 'base64url');
  const params = { N: Number(N), r: Number(r), p: Number(p) };
  const actual = await scrypt(
    String(plain).normalize('NFKC'),
    Buffer.from(salt, 'base64url'),
    expected.length,
    {
      ...params,
      maxmem: 128 * params.N * params.r * 2,
    },
  );
  return crypto.timingSafeEqual(actual, expected);
}

/** Regole minime per una password robusta. Restituisce l'elenco dei problemi (vuoto = ok). */
export function passwordProblems(plain, minLength) {
  const p = String(plain || '');
  const problems = [];
  if (p.length < minLength) problems.push(`almeno ${minLength} caratteri`);
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(p)).length;
  if (classes < 3) problems.push('almeno 3 tipi tra minuscole, maiuscole, numeri e simboli');
  return problems;
}
