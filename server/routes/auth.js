import { Router } from 'express';

export function authRoutes({ auth, demo, audit }) {
  const r = Router();
  r.post('/login', (req, res) => {
    if (audit) {
      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          audit.record({
            action: 'login_ok',
            detail: 'Accesso amministratore riuscito al pannello',
            ip: req.ip,
            severity: 'info',
          });
        } else if (res.statusCode === 401 || res.statusCode === 429) {
          audit.record({
            action: 'login_failed',
            detail:
              res.statusCode === 429
                ? 'Tentativo di accesso bloccato per troppi errori'
                : 'Tentativo di accesso con credenziali o codice 2FA errati',
            ip: req.ip,
            severity: 'warning',
          });
        }
      });
    }
    return auth.login(req, res);
  });
  r.post('/logout', (req, res) => auth.logout(req, res));
  r.get('/me', (req, res) => {
    const actor = auth.actorOf
      ? auth.actorOf(req)
      : { authenticated: auth.isAuthenticated(req), role: 'admin', site: null, label: null };
    res.json({
      authenticated: actor.authenticated,
      demo,
      role: actor.authenticated ? actor.role : null,
      site: actor.site || null,
      label: actor.label || null,
    });
  });
  return r;
}
