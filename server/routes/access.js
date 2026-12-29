import express, { Router } from 'express';
import { AccessError } from '../core/access.js';
import { ViewerTokenError } from '../core/viewer-tokens.js';
import { ApiKeyError } from '../core/api-keys.js';
import { isSameOrigin } from '../security/http.js';
import { log } from '../lib/log.js';

const escapeHtml = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

const ALLOWED_DURATIONS = new Set(['4', '24', 'permanent']);

/**
 * Pagina di sblocco mobile / emergenza: solo HTML e CSS leggero, zero JavaScript, così si apre
 * istantaneamente anche in 4G con poco segnale. Stile coerente Deep Obsidian + Blu Elettrico.
 */
const recoveryPage = ({
  token,
  ip,
  error,
  show2fa,
  duration = '4',
  label = 'Accesso mobile',
}) => `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Accesso mobile e di emergenza · ProxPulse</title>
<link rel="stylesheet" href="/sblocco/${token}/stile.css">
</head>
<body>
<main>
<div class="badge">Accesso di emergenza · Mobile / 4G</div>
<h1>Autorizza questa connessione</h1>
<p>Sei collegato da <strong>${escapeHtml(ip)}</strong>. Conferma le credenziali per aprire ProxPulse
da questa rete senza toccare l'IP fisso dell'ufficio.</p>
${error ? `<p role="alert">${escapeHtml(error)}</p>` : ''}
<form method="post" action="/sblocco/${token}">
  <div class="field">
    <label for="password">Password amministratore</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
  </div>
  ${
    show2fa
      ? `<div class="field">
    <label for="totp">Codice Authenticator (6 cifre o codice di recupero)</label>
    <input id="totp" name="totp" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="123 456" required>
  </div>`
      : ''
  }
  <fieldset class="dur">
    <legend>Per quanto tempo autorizzare questo IP?</legend>
    <div class="pills">
      <label class="pill"><input type="radio" name="duration" value="4" ${duration === '4' ? 'checked' : ''}><span><strong>4 ore</strong><small>Ideale in 4G</small></span></label>
      <label class="pill"><input type="radio" name="duration" value="24" ${duration === '24' ? 'checked' : ''}><span><strong>24 ore</strong><small>Giornata fuori</small></span></label>
      <label class="pill"><input type="radio" name="duration" value="permanent" ${duration === 'permanent' ? 'checked' : ''}><span><strong>Permanente</strong><small>Nuovo IP fisso</small></span></label>
    </div>
  </fieldset>
  <div class="field">
    <label for="label">Nome connessione (opzionale)</label>
    <input id="label" name="label" type="text" maxlength="40" value="${escapeHtml(label)}" placeholder="Es. Telefono 4G, Casa">
  </div>
  ${
    show2fa
      ? `<label class="check"><input type="checkbox" name="trustDevice" value="1" checked><span>Ricorda questo dispositivo per 30 giorni</span></label>`
      : ''
  }
  <button>Autorizza e apri ProxPulse</button>
</form>
</main>
</body>
</html>
`;

const RECOVERY_CSS = `
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 1rem;
  background: radial-gradient(circle at top, #101b33 0%, #070b14 60%); color: #eef2ff;
  font: 15px/1.5 system-ui, -apple-system, sans-serif; }
main { width: min(28rem, 100%); padding: 1.75rem; border: 1px solid #1e293b; border-radius: 1.25rem;
  background: rgba(13, 19, 34, 0.94); box-shadow: 0 24px 60px -20px rgba(0, 0, 0, 0.7); }
.badge { display: inline-block; margin-bottom: 0.75rem; padding: 0.25rem 0.65rem; border-radius: 999px;
  border: 1px solid rgba(59, 130, 246, 0.35); background: rgba(37, 99, 235, 0.16); color: #93c5fd;
  font-size: 0.75rem; font-weight: 600; }
h1 { margin: 0 0 0.5rem; font-size: 1.3rem; letter-spacing: -0.02em; }
p { margin: 0 0 1.1rem; color: #94a3b8; font-size: 0.92rem; }
strong { color: #f8fafc; font-family: ui-monospace, monospace; }
[role='alert'] { padding: 0.65rem 0.85rem; border: 1px solid rgba(242, 84, 73, 0.45); border-radius: 0.75rem;
  background: rgba(242, 84, 73, 0.12); color: #fca5a5; font-size: 0.88rem; }
.field { margin-bottom: 0.95rem; }
label { display: block; margin-bottom: 0.35rem; font-size: 0.8rem; font-weight: 500; color: #94a3b8; }
input[type='password'], input[type='text'] { width: 100%; padding: 0.65rem 0.85rem; border-radius: 0.75rem;
  border: 1px solid #26334d; background: #070b14; color: #f8fafc; font: inherit; }
fieldset.dur { border: 0; margin: 0 0 0.95rem; padding: 0; }
fieldset.dur legend { margin-bottom: 0.45rem; font-size: 0.8rem; font-weight: 500; color: #94a3b8; }
.pills { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.5rem; }
.pill { position: relative; margin: 0; cursor: pointer; }
.pill input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
.pill span { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 0.1rem;
  padding: 0.55rem 0.35rem; border-radius: 0.75rem; border: 1px solid #26334d; background: #0a1020; transition: 0.15s; }
.pill strong { font-family: inherit; font-size: 0.84rem; color: #e2e8f0; }
.pill small { font-size: 0.68rem; color: #94a3b8; }
.pill input:checked + span { border-color: #3b82f6; background: rgba(37, 99, 235, 0.22);
  box-shadow: 0 0 0 1px rgba(59, 130, 246, 0.5); }
.pill input:focus-visible + span { outline: 2px solid #3b82f6; outline-offset: 2px; }
.check { display: flex; align-items: center; gap: 0.55rem; margin-bottom: 1rem; font-size: 0.82rem; color: #cbd5e1; cursor: pointer; }
.check input { width: 1rem; height: 1rem; accent-color: #2563eb; }
button { width: 100%; padding: 0.75rem 1rem; border: 0; border-radius: 0.75rem;
  background: linear-gradient(135deg, #2563eb, #1d4ed8); color: #ffffff; font: inherit; font-weight: 600;
  cursor: pointer; box-shadow: 0 10px 24px -8px rgba(37, 99, 235, 0.65); }
button:hover { filter: brightness(1.08); }
:focus-visible { outline: 2px solid #3b82f6; outline-offset: 2px; }
`;

/**
 * Link di sblocco mobile / emergenza (/sblocco/CODICE): consente di accedere da reti 4G o IP dinamici
 * senza esporre il login al resto di internet e senza lasciare aperti per sempre vecchi IP mobili.
 * Con un codice errato la richiesta prosegue come qualsiasi altra (403), senza rivelare se il link esiste.
 */
export function accessRecoveryRoutes({ access, auth, twoFactor, audit, config }) {
  const r = Router();
  const withToken = (req, _res, next) => next(access.isRecoveryToken(req.params.token) ? undefined : 'route');
  const show = (req, res, { status = 200, error = '', duration = '4', label = 'Accesso mobile' } = {}) =>
    res
      .status(status)
      .setHeader('Cache-Control', 'no-store')
      .type('html')
      .send(
        recoveryPage({
          token: req.params.token,
          ip: access.describe(req.ip).mine,
          error,
          show2fa: Boolean(twoFactor?.isEnabled() && auth.needsTwoFactor?.(req)),
          duration,
          label,
        }),
      );

  r.get('/sblocco/:token', withToken, (req, res) => show(req, res));
  r.get('/sblocco/:token/stile.css', withToken, (_req, res) => res.type('css').send(RECOVERY_CSS));
  r.post(
    '/sblocco/:token',
    withToken,
    express.urlencoded({ extended: false, limit: '2kb' }),
    async (req, res) => {
      if (!isSameOrigin(req, config?.publicUrl || '')) {
        return res.status(403).type('text/plain').send('Origine della richiesta non consentita');
      }
      const duration = ALLOWED_DURATIONS.has(req.body?.duration) ? req.body.duration : '4';
      const label =
        typeof req.body?.label === 'string' && req.body.label.trim()
          ? req.body.label.trim().slice(0, 40)
          : duration === 'permanent'
            ? ''
            : 'Accesso mobile';
      const failure = await auth.loginWith(req, res, req.body?.password, 'unlock', {
        totp: req.body?.totp,
        trustDevice: req.body?.trustDevice === '1',
      });
      if (failure) return show(req, res, { ...failure, duration, label });
      const ttlHours = duration === 'permanent' ? null : Number(duration);
      access.allow(req.ip, { label, ttlHours });
      log.security('panel_unlocked', req.ip);
      audit?.record({
        action: 'panel_unlocked',
        detail: `Accesso sbloccato (${label || 'rete esterna'}, ${ttlHours ? `${ttlHours} ore` : 'permanente'})`,
        ip: req.ip,
        severity: 'warning',
      });
      res.redirect(303, '/');
    },
  );
  return r;
}

/**
 * Ingressi dedicati per TV Wallboard (/tv/TOKEN) e Tecnico sola lettura (/vista/TOKEN).
 * Impostano un cookie HttpOnly con permessi strettamente limitati e reindirizzano subito
 * così il token segreto non resta mai nella barra indirizzi o nella cronologia del browser.
 */
export function viewerEntryRoutes({ viewerTokens, auth, audit }) {
  const r = Router();
  const handle = (expectedScope, dest) => (req, res, next) => {
    if (!viewerTokens || !auth.setViewerCookie) return next('route');
    const item = viewerTokens.verify(req.params.token, { expectedScope });
    if (!item) return next('route');
    auth.setViewerCookie(res, req.params.token, item.expiresAt);
    res.setHeader('Cache-Control', 'no-store');
    log.security('viewer_session_opened', req.ip);
    audit?.record({
      action: 'viewer_session_opened',
      detail: `Accesso ${expectedScope === 'wallboard' ? 'TV Wallboard' : 'Tecnico sola lettura'} "${item.label}"${item.site ? ` (${item.site})` : ''}`,
      ip: req.ip,
      severity: 'info',
    });
    res.redirect(303, dest);
  };
  r.get('/tv/:token', handle('wallboard', '/wallboard'));
  r.get('/vista/:token', handle('readonly', '/'));
  return r;
}

/** Indirizzi ammessi, sblocco mobile, 2FA TOTP, link TV/Tecnico, sessioni attive e registro Audit. */
export function accessRoutes({ access, twoFactor, viewerTokens, apiKeys, audit, auth, config }) {
  const r = Router();
  const state = (req) => ({
    ...access.describe(req.ip),
    twoFactor: twoFactor ? twoFactor.status() : { enabled: false, enabledAt: null, recoveryLeft: 0 },
    viewerTokens: viewerTokens ? viewerTokens.list() : [],
    apiKeys: apiKeys ? apiKeys.list() : [],
    sessions: auth.listSessions ? auth.listSessions(req) : [],
    audit: audit ? audit.list(60) : [],
  });

  r.get('/access', (req, res) => res.json(state(req)));

  r.put('/access', auth.requirePassword, (req, res) => {
    try {
      access.setEntries(req.body?.entries, { from: req.ip });
    } catch (err) {
      if (err instanceof AccessError) return res.status(400).json({ error: err.message });
      throw err;
    }
    log.security('panel_access_changed', req.ip);
    audit?.record({
      action: 'ip_whitelist_updated',
      detail: 'Elenco indirizzi IP autorizzati aggiornato',
      ip: req.ip,
      severity: 'info',
    });
    res.json(state(req));
  });

  /** Crea il link di sblocco mobile/emergenza (sostituisce quello precedente): si vede solo ora. */
  r.post('/access/recovery', auth.requirePassword, (req, res) => {
    const base = config.publicUrl || `${req.protocol}://${req.get('host')}`;
    const link = `${base}/sblocco/${access.createRecovery()}`;
    log.security('panel_recovery_created', req.ip);
    audit?.record({
      action: 'mobile_link_created',
      detail: 'Generato nuovo link personale di sblocco mobile / 4G',
      ip: req.ip,
      severity: 'info',
    });
    res.json({ ...state(req), link });
  });

  r.delete('/access/recovery', (req, res) => {
    access.revokeRecovery();
    log.security('panel_recovery_revoked', req.ip);
    audit?.record({
      action: 'mobile_link_revoked',
      detail: 'Link personale di sblocco mobile revocato',
      ip: req.ip,
      severity: 'warning',
    });
    res.json(state(req));
  });

  /* ---------------- 2FA TOTP (Authenticator) ---------------- */

  r.post('/access/2fa/setup', auth.requirePassword, (req, res) => {
    let account = 'admin';
    if (config.publicUrl) {
      try {
        account = new URL(config.publicUrl).hostname || 'admin';
      } catch {
        account = 'admin';
      }
    }
    const setup = twoFactor.beginSetup(account);
    res.json(setup);
  });

  r.post('/access/2fa/confirm', (req, res) => {
    const result = twoFactor.confirmSetup(req.body?.code);
    if (!result.ok) return res.status(400).json({ error: result.error });
    log.security('panel_2fa_enabled', req.ip);
    audit?.record({
      action: '2fa_enabled',
      detail: 'Autenticazione a 2 fattori (2FA Authenticator) attivata',
      ip: req.ip,
      severity: 'info',
    });
    res.json({ ...state(req), recoveryCodes: result.recoveryCodes });
  });

  r.post('/access/2fa/recovery-codes', auth.requirePassword, (req, res) => {
    const recoveryCodes = twoFactor.regenerateRecoveryCodes();
    if (!recoveryCodes) return res.status(400).json({ error: 'Il 2FA non è attivo' });
    log.security('panel_2fa_recovery_regenerated', req.ip);
    audit?.record({
      action: '2fa_recovery_regenerated',
      detail: 'Codici di recupero 2FA rigenerati',
      ip: req.ip,
      severity: 'warning',
    });
    res.json({ ...state(req), recoveryCodes });
  });

  r.post('/access/2fa/revoke-devices', auth.requirePassword, (req, res) => {
    if (!twoFactor.revokeTrustedDevices()) return res.status(400).json({ error: 'Il 2FA non è attivo' });
    log.security('panel_2fa_devices_revoked', req.ip);
    audit?.record({
      action: '2fa_devices_revoked',
      detail: 'Tutti i dispositivi fidati 2FA revocati',
      ip: req.ip,
      severity: 'warning',
    });
    res.json(state(req));
  });

  r.post('/access/2fa/disable', auth.requirePassword, (req, res) => {
    twoFactor.disable();
    log.security('panel_2fa_disabled', req.ip);
    audit?.record({
      action: '2fa_disabled',
      detail: 'Autenticazione a 2 fattori (2FA) disattivata',
      ip: req.ip,
      severity: 'critical',
    });
    res.json(state(req));
  });

  /* ---------------- Sessioni / dispositivi attivi ---------------- */

  r.delete('/access/sessions/:id', (req, res) => {
    if (!auth.revokeSession?.(req.params.id)) return res.status(404).json({ error: 'Sessione non trovata' });
    log.security('panel_session_revoked', req.ip);
    audit?.record({
      action: 'session_revoked',
      detail: 'Disconnessa una sessione amministratore attiva',
      ip: req.ip,
      severity: 'info',
    });
    res.json(state(req));
  });

  r.post('/access/sessions/revoke-others', (req, res) => {
    const count = auth.revokeOtherSessions?.(req) || 0;
    log.security('panel_other_sessions_revoked', req.ip);
    audit?.record({
      action: 'other_sessions_revoked',
      detail: `Disconnessi altri ${count} dispositivi amministratore`,
      ip: req.ip,
      severity: 'warning',
    });
    res.json({ ...state(req), revoked: count });
  });

  /* ---------------- Link TV Wallboard & Tecnico sola lettura ---------------- */

  r.post('/access/viewers', auth.requirePassword, (req, res) => {
    if (!viewerTokens) return res.status(400).json({ error: 'Funzione non disponibile' });
    try {
      const { token, item } = viewerTokens.create({
        scope: req.body?.scope,
        label: req.body?.label,
        site: req.body?.site,
        ttlDays: req.body?.ttlDays,
      });
      const base = config.publicUrl || `${req.protocol}://${req.get('host')}`;
      const pathSeg = item.scope === 'wallboard' ? 'tv' : 'vista';
      const link = `${base}/${pathSeg}/${token}`;
      log.security('viewer_token_created', req.ip);
      audit?.record({
        action: 'viewer_token_created',
        detail: `Creato link ${item.scope === 'wallboard' ? 'TV Wallboard' : 'Tecnico sola lettura'} "${item.label}"${item.site ? ` (sede: ${item.site})` : ''}`,
        ip: req.ip,
        severity: 'info',
      });
      res.status(201).json({ ...state(req), link, item });
    } catch (err) {
      if (err instanceof ViewerTokenError) return res.status(400).json({ error: err.message });
      throw err;
    }
  });

  r.delete('/access/viewers/:id', (req, res) => {
    if (!viewerTokens?.revoke(req.params.id))
      return res.status(404).json({ error: 'Link di accesso non trovato' });
    log.security('viewer_token_revoked', req.ip);
    audit?.record({
      action: 'viewer_token_revoked',
      detail: 'Revocato un link TV Wallboard / Tecnico sola lettura',
      ip: req.ip,
      severity: 'warning',
    });
    res.json(state(req));
  });

  /* ---------------- Chiavi API in sola lettura (Prometheus /metrics & /api/v1/status) ---------------- */

  r.post('/access/api-keys', auth.requirePassword, (req, res) => {
    if (!apiKeys) return res.status(400).json({ error: 'Funzione non disponibile' });
    try {
      const { key, item } = apiKeys.create({
        label: req.body?.label,
        ttlDays: req.body?.ttlDays,
      });
      log.security('api_key_created', req.ip);
      audit?.record({
        action: 'api_key_created',
        detail: `Creata chiave API in sola lettura "${item.label}"`,
        ip: req.ip,
        severity: 'info',
      });
      res.status(201).json({ ...state(req), key, item });
    } catch (err) {
      if (err instanceof ApiKeyError) return res.status(400).json({ error: err.message });
      throw err;
    }
  });

  r.delete('/access/api-keys/:id', (req, res) => {
    if (!apiKeys?.revoke(req.params.id)) return res.status(404).json({ error: 'Chiave API non trovata' });
    log.security('api_key_revoked', req.ip);
    audit?.record({
      action: 'api_key_revoked',
      detail: 'Revocata una chiave API in sola lettura',
      ip: req.ip,
      severity: 'warning',
    });
    res.json(state(req));
  });

  return r;
}
