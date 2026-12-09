import { Router } from 'express';

export function authRoutes({ auth, demo }) {
  const r = Router();
  r.post('/login', (req, res) => auth.login(req, res));
  r.post('/logout', (req, res) => auth.logout(req, res));
  r.get('/me', (req, res) => res.json({ authenticated: auth.isAuthenticated(req), demo }));
  return r;
}
