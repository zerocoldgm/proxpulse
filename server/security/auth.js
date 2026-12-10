import { setTimeout as sleep } from 'node:timers/promises';
import { createSessionStore } from './sessions.js';
import { clientKey, createFailureLimiter } from './rate-limit.js';
import { hashPassword, isPasswordHash, verifyPassword, passwordProblems } from './password.js';
import { log } from '../lib/log.js';

const MINUTE = 60 * 1000;

function parseCookies(header = '') {
  const out = new Map();
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    try {
      out.set(part.slice(0, i).trim(), decodeURIComponent(part.slice(i + 1).trim()));
    } catch {
      /* cookie malformato: ignorato */
    }
  }
  return out;
}

/**
 * Autenticazione a password singola (amministratore) con sessioni lato server.
 * - password verificata contro un hash scrypt (mai confrontata in chiaro)
 * - 5 tentativi falliti per IP (per rete /64 con IPv6) in 15 minuti => blocco di 15 minuti;
 *   il tentativo è contato prima della verifica, così tante richieste insieme non lo aggirano
 * - ogni errore costa almeno ~1 secondo
 * `disabled` (demo senza password) lascia entrare chiunque: mai in produzione.
 */
export async function createAuth(opts) {
  const {
    passwordHash,
    password,
    minPasswordLength,
    sessionHours,
    sessionIdleMinutes,
    secureCookies,
    production,
    disabled,
  } = opts;
  const cookieName = secureCookies ? '__Host-pp_session' : 'pp_session';
  const sessions = createSessionStore({
    absoluteMs: sessionHours * 60 * MINUTE,
    idleMs: sessionIdleMinutes * MINUTE,
  });
  const perIp = createFailureLimiter({ max: 5, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE });

  if (disabled && production)
    throw new Error(
      'La modalità demo senza password non è ammessa in produzione: imposta ADMIN_PASSWORD_HASH',
    );

  let hash = null;
  if (!disabled) {
    if (passwordHash) {
      if (!isPasswordHash(passwordHash))
        throw new Error('ADMIN_PASSWORD_HASH non valido: generalo con "npm run hash-password"');
      hash = passwordHash;
    } else if (password) {
      const problems = passwordProblems(password, minPasswordLength);
      if (problems.length && production)
        throw new Error(`ADMIN_PASSWORD troppo debole: servono ${problems.join(', ')}`);
      if (problems.length)
        log.warn(`Password debole (${problems.join(', ')}): accettata solo fuori produzione`);
      hash = await hashPassword(password);
    } else {
      throw new Error('Imposta ADMIN_PASSWORD_HASH (consigliato) oppure ADMIN_PASSWORD');
    }
  }

  const cookie = (value, maxAgeSec) =>
    [
      `${cookieName}=${value}`,
      'HttpOnly',
      'SameSite=Strict',
      'Path=/',
      `Max-Age=${maxAgeSec}`,
      secureCookies && 'Secure',
    ]
      .filter(Boolean)
      .join('; ');

  const sessionOf = (req) => sessions.touch(parseCookies(req.headers.cookie).get(cookieName));

  /**
   * Verifica la password con lo stesso limite di tentativi del login.
   * Restituisce null se è corretta, altrimenti { status, error } da inviare al client.
   */
  async function checkPassword(req, candidate, event) {
    const key = clientKey(req.ip);
    const blocked = perIp.blockedFor(key);
    if (blocked) {
      log.security(`${event}_blocked`, req.ip);
      return {
        status: 429,
        error: `Troppi tentativi falliti. Riprova tra ${Math.ceil(blocked / MINUTE)} minuti.`,
      };
    }
    perIp.fail(key); // contato subito: le richieste in parallelo trovano il blocco già attivo
    const ok =
      typeof candidate === 'string' && candidate.length <= 1024 && (await verifyPassword(candidate, hash));
    if (!ok) {
      log.security(`${event}_failed`, req.ip);
      await sleep(800 + Math.random() * 400);
      return { status: 401, error: 'Password errata' };
    }
    perIp.reset(key);
    return null;
  }

  function startSession(req, res) {
    const id = sessions.create({ ip: req.ip });
    log.security('login_ok', req.ip);
    res.setHeader('Set-Cookie', cookie(id, sessionHours * 3600));
  }

  return {
    isAuthenticated: (req) => disabled || Boolean(sessionOf(req)),

    requireAuth(req, res, next) {
      if (disabled || sessionOf(req)) return next();
      res.status(401).json({ error: 'Non autenticato' });
    },

    async login(req, res) {
      const failure = disabled
        ? { status: 401, error: 'Password errata' }
        : await checkPassword(req, req.body?.password, 'login');
      if (failure) return res.status(failure.status).json({ error: failure.error });
      startSession(req, res);
      res.json({ ok: true });
    },

    /**
     * Accesso fuori dalla pagina di login (link di emergenza): stessa verifica e stesso limite di
     * tentativi. Apre la sessione e restituisce null, oppure { status, error } se la password non va.
     */
    async loginWith(req, res, candidate, event) {
      const failure = disabled
        ? { status: 401, error: 'Password errata' }
        : await checkPassword(req, candidate, event);
      if (!failure) startSession(req, res);
      return failure;
    },

    /**
     * Middleware per le operazioni delicate (backup, ripristino, spostamento agent):
     * oltre alla sessione chiede di nuovo la password nel campo "password" del corpo.
     */
    async requirePassword(req, res, next) {
      if (disabled) return next();
      const failure = await checkPassword(req, req.body?.password, 'confirm');
      if (failure)
        return res.status(failure.status === 401 ? 403 : failure.status).json({ error: failure.error });
      next();
    },

    logout(req, res) {
      sessions.destroy(parseCookies(req.headers.cookie).get(cookieName));
      res.setHeader('Set-Cookie', cookie('', 0));
      res.json({ ok: true });
    },
  };
}
