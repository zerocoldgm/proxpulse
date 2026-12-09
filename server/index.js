import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { requireAuth, login, logout, isAuthenticated } from './auth.js';
import { listServers, getServer, getServerWithSecret, createServer, updateServer, deleteServer, validate } from './store.js';
import { startPoller, getSnapshots, getSnapshot, getActiveIssues, getHistory, pollOne, forget, checkServer, setCollectors } from './poller.js';
import { SEVERITY } from './health.js';

if (config.demoMode) {
  if (!process.env.DATA_DIR) config.dataDir = path.resolve('./data-demo');
  const { demoCollectors, seedDemoServers } = await import('./demo.js');
  setCollectors(demoCollectors);
  seedDemoServers();
  console.log('[proxpulse] MODALITÀ DEMO attiva: dati simulati, nessuna connessione reale');
} else if (!config.adminPassword) {
  console.error('[proxpulse] ADMIN_PASSWORD non impostata: imposta la variabile d\'ambiente prima di avviare.');
  process.exit(1);
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use(express.json({ limit: '100kb' }));
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

const api = express.Router();
api.post('/login', login);
api.post('/logout', logout);
api.get('/me', (req, res) => res.json({ authenticated: isAuthenticated(req), demo: config.demoMode }));

api.use(requireAuth);

function summarize(snaps) {
  const s = {
    servers: { total: snaps.length, online: 0, offline: 0, warning: 0, critical: 0 },
    nodes: { total: 0, online: 0 },
    disks: { total: 0, ok: 0, failed: 0, unknown: 0, worn: 0 },
    pools: { total: 0, ok: 0, degraded: 0 },
    guests: { vmRunning: 0, vmTotal: 0, ctRunning: 0, ctTotal: 0 },
  };
  for (const x of snaps) {
    if (x.reachable) s.servers.online++;
    else s.servers.offline++;
    if (x.status === 'warning') s.servers.warning++;
    if (x.status === 'critical') s.servers.critical++;
    s.nodes.total += x.nodes.length;
    s.nodes.online += x.nodes.filter((n) => n.online).length;
    for (const d of x.disks) {
      s.disks.total++;
      if (d.health === 'FAILED') s.disks.failed++;
      else if (d.health === 'PASSED') s.disks.ok++;
      else s.disks.unknown++;
      if (d.wearout !== null && d.wearout <= config.thresholds.wearoutWarn) s.disks.worn++;
    }
    for (const p of x.pools) {
      s.pools.total++;
      if (p.health === 'ONLINE') s.pools.ok++;
      else s.pools.degraded++;
    }
    if (x.guests) for (const k of Object.keys(s.guests)) s.guests[k] += x.guests[k];
  }
  return s;
}

const bySeverity = (a, b) => SEVERITY[b.severity] - SEVERITY[a.severity];

api.get('/overview', (_req, res) => {
  const configured = listServers();
  const snaps = configured.map(
    (c) => getSnapshot(c.id) || { id: c.id, name: c.name, type: c.type, host: c.host, port: c.port, enabled: c.enabled, pending: true, reachable: false, status: c.enabled === false ? 'disabled' : 'pending', nodes: [], disks: [], pools: [], storages: [], issues: [] },
  );
  res.json({
    generatedAt: new Date().toISOString(),
    pollIntervalSec: config.pollIntervalSec,
    thresholds: config.thresholds,
    summary: summarize(snaps.filter((s) => !s.pending)),
    servers: snaps,
    issues: getActiveIssues().sort(bySeverity),
  });
});

api.get('/alerts', (_req, res) => {
  res.json({ active: getActiveIssues().sort(bySeverity), history: getHistory() });
});

api.get('/servers', (_req, res) => res.json(listServers()));

api.get('/servers/:id', (req, res) => {
  const s = getServer(req.params.id);
  if (!s) return res.status(404).json({ error: 'Server non trovato' });
  res.json({ server: s, snapshot: getSnapshot(s.id), thresholds: config.thresholds });
});

api.post('/servers', (req, res) => {
  const { errors, value } = validate(req.body || {});
  if (errors.length) return res.status(400).json({ error: errors.join('. ') });
  const s = createServer(value);
  pollOne(s.id);
  res.status(201).json(s);
});

api.put('/servers/:id', (req, res) => {
  if (!getServer(req.params.id)) return res.status(404).json({ error: 'Server non trovato' });
  const { errors, value } = validate(req.body || {}, { partial: true });
  if (errors.length) return res.status(400).json({ error: errors.join('. ') });
  const s = updateServer(req.params.id, value);
  forget(s.id);
  if (s.enabled !== false) pollOne(s.id);
  res.json(s);
});

api.delete('/servers/:id', (req, res) => {
  if (!deleteServer(req.params.id)) return res.status(404).json({ error: 'Server non trovato' });
  forget(req.params.id);
  res.status(204).end();
});

api.post('/servers/:id/refresh', async (req, res) => {
  const snap = await pollOne(req.params.id);
  if (!snap) return res.status(404).json({ error: 'Server non trovato' });
  res.json(snap);
});

/** Prova la connessione con i dati del form, senza salvare. */
api.post('/servers/test', async (req, res) => {
  const body = { ...(req.body || {}) };
  if (body.id && !body.tokenSecret) {
    const existing = getServerWithSecret(body.id);
    if (existing) body.tokenSecret = existing.tokenSecret;
  }
  const { errors, value } = validate(body);
  if (errors.length) return res.status(400).json({ error: errors.join('. ') });
  const snap = await checkServer({ id: `test-${Date.now()}`, ...value });
  res.json({
    ok: snap.reachable,
    error: snap.error,
    version: snap.version,
    latencyMs: snap.latencyMs,
    nodes: snap.nodes.length,
    disks: snap.disks.length,
    pools: snap.pools.length,
    warnings: snap.warnings,
  });
});

app.use('/api', api);

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Errore interno' });
});

app.listen(config.port, config.host, () => {
  console.log(`[proxpulse] in ascolto su http://${config.host}:${config.port} (polling ogni ${config.pollIntervalSec}s)`);
  startPoller();
});
