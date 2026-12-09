import crypto from 'node:crypto';
import { config } from './config.js';
import { hmac } from './crypto.js';

const COOKIE = 'pp_session';
const attempts = new Map(); // ip -> { count, until }

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function parseCookies(header = '') {
  return Object.fromEntries(
    header
      .split(';')
      .map((p) => p.trim().split('='))
      .filter((p) => p.length === 2)
      .map(([k, v]) => [k, decodeURIComponent(v)]),
  );
}

function makeToken() {
  const exp = Date.now() + config.sessionHours * 3600 * 1000;
  const payload = `${exp}.${crypto.randomBytes(8).toString('hex')}`;
  return `${payload}.${hmac(payload)}`;
}

function validToken(token) {
  if (!token) return false;
  const i = token.lastIndexOf('.');
  const payload = token.slice(0, i);
  const sig = token.slice(i + 1);
  if (!payload || !safeEqual(sig, hmac(payload))) return false;
  return Number(payload.split('.')[0]) > Date.now();
}

export function isAuthenticated(req) {
  if (config.demoMode && !config.adminPassword) return true;
  return validToken(parseCookies(req.headers.cookie)[COOKIE]);
}

export function requireAuth(req, res, next) {
  if (isAuthenticated(req)) return next();
  res.status(401).json({ error: 'Non autenticato' });
}

export function login(req, res) {
  const ip = req.ip;
  const a = attempts.get(ip);
  if (a && a.until > Date.now()) {
    return res.status(429).json({ error: 'Troppi tentativi, riprova tra qualche minuto' });
  }
  if (!config.adminPassword || !safeEqual(req.body?.password || '', config.adminPassword)) {
    const count = (a?.count || 0) + 1;
    attempts.set(ip, { count, until: count >= 5 ? Date.now() + 5 * 60 * 1000 : 0 });
    return res.status(401).json({ error: 'Password errata' });
  }
  attempts.delete(ip);
  const flags = ['HttpOnly', 'SameSite=Strict', 'Path=/', `Max-Age=${config.sessionHours * 3600}`];
  if (config.secureCookies) flags.push('Secure');
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(makeToken())}; ${flags.join('; ')}`);
  res.json({ ok: true });
}

export function logout(_req, res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
  res.json({ ok: true });
}
