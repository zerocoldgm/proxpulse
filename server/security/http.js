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

/**
 * Protezione CSRF per le richieste che modificano dati: devono essere JSON e, se il browser
 * dichiara da dove partono (Origin, Sec-Fetch-Site), devono partire da ProxPulse stesso.
 * Insieme al cookie SameSite=Strict impedisce a siti terzi di agire a nome dell'utente.
 * `publicUrl` è l'indirizzo pubblico di ProxPulse; se manca vale quello della richiesta.
 */
export function expectedOriginOf(req, publicUrl = '') {
  if (publicUrl) {
    try {
      return new URL(publicUrl).origin;
    } catch {
      return publicUrl.replace(/\/+$/, '');
    }
  }
  return `${req.protocol}://${req.get('host')}`;
}

export function isSameOrigin(req, publicUrl = '') {
  const origin = req.get('origin');
  const site = req.get('sec-fetch-site');
  const expected = expectedOriginOf(req, publicUrl);
  if (origin && origin !== expected) return false;
  if (site && site !== 'same-origin' && site !== 'none') return false;
  return true;
}

export function requireSameOriginJson({ publicUrl = '' } = {}) {
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (!isSameOrigin(req, publicUrl)) {
      return res.status(403).json({ error: 'Origine della richiesta non consentita' });
    }
    if (req.method !== 'DELETE' && !req.is('application/json')) {
      return res.status(415).json({ error: 'Content-Type deve essere application/json' });
    }
    next();
  };
}
