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

function appendSetCookie(res, value) {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) res.setHeader('Set-Cookie', value);
  else if (Array.isArray(prev)) res.setHeader('Set-Cookie', [...prev, value]);
  else res.setHeader('Set-Cookie', [String(prev), value]);
}

/**
 * Autenticazione amministratore con sessioni lato server + 2FA TOTP opzionale (RFC 6238) +
 * cookie dispositivo fidato (30 giorni).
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
    twoFactor = null,
    viewerTokens = null,
  } = opts;
  const cookieName = secureCookies ? '__Host-pp_session' : 'pp_session';
  const trustCookieName = secureCookies ? '__Host-pp_device' : 'pp_device';
  const viewerCookieName = secureCookies ? '__Host-pp_viewer' : 'pp_viewer';
  const sessions = createSessionStore({
    absoluteMs: sessionHours * 60 * MINUTE,
    idleMs: sessionIdleMinutes * MINUTE,
  });
  const perIp = createFailureLimiter({ max: 5, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE });
  // Limiter separato per 2FA: una password corretta non azzera mai i tentativi falliti del codice TOTP
  const perIp2fa = createFailureLimiter({ max: 5, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE });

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

  const cookie = (name, value, maxAgeSec, sameSite = 'Strict') =>
    [
      `${name}=${value}`,
      'HttpOnly',
      `SameSite=${sameSite}`,
      'Path=/',
      `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
      secureCookies && 'Secure',
    ]
      .filter(Boolean)
      .join('; ');

  const sessionIdOf = (req) => parseCookies(req.headers.cookie).get(cookieName);
  const sessionOf = (req) => sessions.touch(sessionIdOf(req));
  const viewerOf = (req) => {
    if (!viewerTokens) return null;
    const raw = parseCookies(req.headers.cookie).get(viewerCookieName);
    return raw ? viewerTokens.verify(raw) : null;
  };
  const actorOf = (req) => {
    if (sessionOf(req)) return { authenticated: true, role: 'admin', site: null, label: null };
    const v = viewerOf(req);
    if (v) return { authenticated: true, role: v.scope, site: v.site || null, label: v.label || null };
    if (disabled) return { authenticated: true, role: 'admin', site: null, label: null };
    return { authenticated: false, role: null, site: null, label: null };
  };
  const isTrustedDevice = (req) =>
    Boolean(twoFactor?.verifyTrustToken(parseCookies(req.headers.cookie).get(trustCookieName)));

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

  /** Verifica il secondo fattore TOTP / codice di recupero quando attivo (e il dispositivo non è già fidato). */
  async function checkSecondFactor(req, totp, event) {
    if (!twoFactor?.isEnabled() || isTrustedDevice(req)) return null;
    const key = clientKey(req.ip);
    const blocked = perIp2fa.blockedFor(key);
    if (blocked) {
      log.security(`${event}_2fa_blocked`, req.ip);
      return {
        status: 429,
        requires2fa: true,
        error: `Troppi tentativi falliti. Riprova tra ${Math.ceil(blocked / MINUTE)} minuti.`,
      };
    }
    const raw = typeof totp === 'string' ? totp.trim() : '';
    if (!raw) {
      return {
        status: 401,
        requires2fa: true,
        error: 'Inserisci il codice a 6 cifre della tua app Authenticator (o un codice di recupero).',
      };
    }
    perIp2fa.fail(key);
    const check = twoFactor.verify(raw);
    if (!check.ok) {
      log.security(`${event}_2fa_failed`, req.ip);
      await sleep(800 + Math.random() * 400);
      return { status: 401, requires2fa: true, error: 'Codice 2FA non valido' };
    }
    perIp2fa.reset(key);
    if (check.usedRecovery) log.security(`${event}_recovery_code_used`, req.ip);
    return null;
  }

  function startSession(req, res, { trustDevice = false } = {}) {
    const id = sessions.create({ ip: clientKey(req.ip), userAgent: req.headers['user-agent'] });
    log.security('login_ok', req.ip);
    appendSetCookie(res, cookie(cookieName, id, sessionHours * 3600));
    if (trustDevice && twoFactor?.isEnabled()) {
      const token = twoFactor.issueTrustToken();
      if (token) appendSetCookie(res, cookie(trustCookieName, token, twoFactor.trustTtlSec));
    }
  }

  return {
    isAuthenticated: (req) => actorOf(req).authenticated,
    actorOf,
    viewerOf,

    setViewerCookie(res, token, expiresAt = null) {
      const ttlSec = expiresAt
        ? Math.max(60, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000))
        : 365 * 24 * 3600;
      appendSetCookie(res, cookie(viewerCookieName, token, ttlSec, 'Lax'));
    },

    requireAuth(req, res, next) {
      const actor = actorOf(req);
      if (actor.authenticated) {
        req.actor = actor;
        return next();
      }
      res.status(401).json({ error: 'Non autenticato' });
    },

    requireAdmin(req, res, next) {
      const actor = req.actor || actorOf(req);
      if (!actor.authenticated) return res.status(401).json({ error: 'Non autenticato' });
      if (actor.role !== 'admin')
        return res.status(403).json({ error: 'Operazione riservata all’amministratore' });
      next();
    },

    requireReadOnlyOrAdmin(req, res, next) {
      const actor = req.actor || actorOf(req);
      if (!actor.authenticated) return res.status(401).json({ error: 'Non autenticato' });
      if (actor.role === 'wallboard')
        return res.status(403).json({ error: 'Accesso limitato alla sola Modalità TV' });
      next();
    },

    async login(req, res) {
      const failure = disabled
        ? { status: 401, error: 'Password errata' }
        : await checkPassword(req, req.body?.password, 'login');
      if (failure) return res.status(failure.status).json({ error: failure.error });

      const twoFaFailure = await checkSecondFactor(req, req.body?.totp, 'login');
      if (twoFaFailure) {
        return res
          .status(twoFaFailure.status)
          .json({ error: twoFaFailure.error, requires2fa: Boolean(twoFaFailure.requires2fa) });
      }
      startSession(req, res, { trustDevice: Boolean(req.body?.trustDevice) });
      res.json({ ok: true });
    },

    /**
     * Accesso fuori dalla pagina di login (sblocco mobile / emergenza): stessa verifica password +
     * 2FA (se attivo) e stesso limite di tentativi. Apre la sessione e restituisce null oppure { status, error }.
     */
    async loginWith(req, res, candidate, event, { totp = '', trustDevice = false } = {}) {
      const failure = disabled
        ? { status: 401, error: 'Password errata' }
        : await checkPassword(req, candidate, event);
      if (failure) return failure;
      const twoFaFailure = await checkSecondFactor(req, totp, event);
      if (twoFaFailure) return twoFaFailure;
      startSession(req, res, { trustDevice });
      return null;
    },

    /**
     * Middleware per le operazioni delicate (backup, ripristino, modifica IP, 2FA, spostamento agent):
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
      sessions.destroy(sessionIdOf(req));
      appendSetCookie(res, cookie(cookieName, '', 0));
      appendSetCookie(res, cookie(viewerCookieName, '', 0, 'Lax'));
      res.json({ ok: true });
    },

    /** Dispositivi/sessioni attive da mostrare nella pagina Sicurezza. */
    listSessions(req) {
      const list = sessions.list(sessionIdOf(req));
      // in modalità demo senza password non viene creata una sessione al login: mostriamo la scheda corrente
      if (disabled && !list.length) {
        return [
          {
            id: 'demo',
            ip: clientKey(req.ip),
            device: `${req.headers['user-agent'] ? 'Questo browser' : 'Sessione demo'} (demo)`,
            createdAt: new Date().toISOString(),
            lastSeen: new Date().toISOString(),
            current: true,
          },
        ];
      }
      return list;
    },

    revokeSession(publicId) {
      return sessions.revokeByPublicId(publicId);
    },

    revokeOtherSessions(req) {
      return sessions.revokeOthers(sessionIdOf(req));
    },

    needsTwoFactor(req) {
      return Boolean(twoFactor?.isEnabled() && !isTrustedDevice(req));
    },
  };
}
