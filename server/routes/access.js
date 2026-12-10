import express, { Router } from 'express';
import { AccessError } from '../core/access.js';
import { log } from '../lib/log.js';

const escapeHtml = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

/** Pagina del link di emergenza: solo HTML e un foglio di stile, così funziona senza il resto dell'interfaccia. */
const recoveryPage = ({ token, ip, error }) => `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Accesso di emergenza · ProxPulse</title>
<link rel="stylesheet" href="/sblocco/${token}/stile.css">
</head>
<body>
<main>
<h1>Accesso di emergenza</h1>
<p>Sei collegato dall'indirizzo <strong>${escapeHtml(ip)}</strong>. Inserisci la password di ProxPulse:
l'indirizzo viene aggiunto a quelli ammessi e si apre il pannello.</p>
${error ? `<p role="alert">${escapeHtml(error)}</p>` : ''}
<form method="post" action="/sblocco/${token}">
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
<button>Entra</button>
</form>
</main>
</body>
</html>
`;

const RECOVERY_CSS = `
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0a0e14; color: #e6eaf0;
  font: 15px/1.5 system-ui, sans-serif; }
main { width: min(26rem, calc(100vw - 3rem)); padding: 1.75rem; border: 1px solid #232b38; border-radius: 1rem;
  background: #10151d; }
h1 { margin: 0 0 0.75rem; font-size: 1.2rem; }
p { margin: 0 0 1rem; color: #9aa7b8; }
strong { color: #e6eaf0; font-family: ui-monospace, monospace; }
[role='alert'] { padding: 0.6rem 0.8rem; border: 1px solid #7f2b33; border-radius: 0.6rem; background: #2a1215;
  color: #ff8d96; }
label { display: block; margin-bottom: 0.4rem; font-size: 0.8rem; color: #9aa7b8; }
input, button { box-sizing: border-box; width: 100%; padding: 0.65rem 0.8rem; border-radius: 0.6rem; font: inherit; }
input { border: 1px solid #2f3947; background: #0a0e14; color: inherit; }
button { margin-top: 1rem; border: 0; background: #ff6a3d; color: #14100e; font-weight: 600; cursor: pointer; }
:focus-visible { outline: 2px solid #ff6a3d; outline-offset: 2px; }
`;

/**
 * Link di emergenza (/sblocco/CODICE): l'unica strada, oltre a SSH, per chi è rimasto fuori perché il
 * suo indirizzo è cambiato. Servono il codice del link e la password: con il codice sbagliato la
 * richiesta prosegue come qualsiasi altra, quindi da un indirizzo non ammesso riceve lo stesso rifiuto
 * e non si può capire se un link esiste. La password ha lo stesso limite di tentativi del login.
 */
export function accessRecoveryRoutes({ access, auth }) {
  const r = Router();
  const withToken = (req, _res, next) => next(access.isRecoveryToken(req.params.token) ? undefined : 'route');
  const show = (req, res, { status = 200, error = '' } = {}) =>
    res
      .status(status)
      .setHeader('Cache-Control', 'no-store')
      .type('html')
      .send(recoveryPage({ token: req.params.token, ip: access.describe(req.ip).mine, error }));

  r.get('/sblocco/:token', withToken, (req, res) => show(req, res));
  r.get('/sblocco/:token/stile.css', withToken, (_req, res) => res.type('css').send(RECOVERY_CSS));
  r.post(
    '/sblocco/:token',
    withToken,
    express.urlencoded({ extended: false, limit: '2kb' }),
    async (req, res) => {
      const failure = await auth.loginWith(req, res, req.body?.password, 'unlock');
      if (failure) return show(req, res, failure);
      access.allow(req.ip);
      log.security('panel_unlocked', req.ip);
      res.redirect(303, '/');
    },
  );
  return r;
}

/** Indirizzi ammessi al pannello e link di emergenza, gestiti dalla pagina Sicurezza. */
export function accessRoutes({ access, auth, config }) {
  const r = Router();
  const state = (req) => access.describe(req.ip);

  r.get('/access', (req, res) => res.json(state(req)));

  r.put('/access', auth.requirePassword, (req, res) => {
    try {
      access.setEntries(req.body?.entries, { from: req.ip });
    } catch (err) {
      if (err instanceof AccessError) return res.status(400).json({ error: err.message });
      throw err;
    }
    log.security('panel_access_changed', req.ip);
    res.json(state(req));
  });

  /** Crea il link di emergenza (sostituisce quello precedente): l'indirizzo completo si vede solo ora. */
  r.post('/access/recovery', auth.requirePassword, (req, res) => {
    const base = config.publicUrl || `${req.protocol}://${req.get('host')}`;
    const link = `${base}/sblocco/${access.createRecovery()}`;
    log.security('panel_recovery_created', req.ip);
    res.json({ ...state(req), link });
  });

  r.delete('/access/recovery', (req, res) => {
    access.revokeRecovery();
    log.security('panel_recovery_revoked', req.ip);
    res.json(state(req));
  });

  return r;
}
