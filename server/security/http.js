import { config } from '../config.js';

/**
 * Header di sicurezza per tutte le risposte. La CSP consente solo risorse servite da ProxPulse stesso:
 * niente script inline, niente risorse esterne, niente iframe.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function securityHeaders(_req, res, next) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  next();
}

function expectedOrigin(req) {
  return config.publicUrl || `${req.protocol}://${req.get('host')}`;
}

/**
 * Protezione CSRF per le richieste che modificano dati: devono essere JSON e, se il browser
 * dichiara un'origine, deve coincidere con quella di ProxPulse. Insieme al cookie SameSite=Strict
 * impedisce a siti terzi di agire a nome dell'utente.
 */
export function requireSameOriginJson(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin && origin !== expectedOrigin(req)) {
    return res.status(403).json({ error: 'Origine della richiesta non consentita' });
  }
  if (req.method !== 'DELETE' && !req.is('application/json')) {
    return res.status(415).json({ error: 'Content-Type deve essere application/json' });
  }
  next();
}
