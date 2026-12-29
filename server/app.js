import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { securityHeaders, requireSameOriginJson } from './security/http.js';
import { onlyFrom } from './security/allow-ips.js';
import { authRoutes } from './routes/auth.js';
import { agentScriptRoutes, agentReportRoutes } from './routes/agent.js';
import { integrationRoutes } from './routes/integration.js';
import { serverRoutes } from './routes/servers.js';
import { agentFleetRoutes } from './routes/agents.js';
import { updateRoutes } from './routes/updates.js';
import { overviewRoutes } from './routes/overview.js';
import { backupRoutes, RESTORE_BODY_LIMIT } from './routes/backup.js';
import { notificationRoutes } from './routes/notifications.js';
import { accessRecoveryRoutes, accessRoutes, viewerEntryRoutes } from './routes/access.js';
import { log } from './lib/log.js';

const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/dist');

/**
 * Costruisce l'applicazione Express. Ordine dei middleware:
 * header di sicurezza → endpoint pubblici (script e report agent, link di emergenza) → solo indirizzi
 * ammessi (se c'è un elenco) → controllo origine/JSON → login → autenticazione → API protette → frontend.
 *
 * Il corpo delle richieste è JSON di al massimo 100 kB; solo il ripristino accetta un file di
 * backup intero, e solo dopo l'autenticazione.
 */
export function createApp({ auth, services }) {
  const { config, poller, access } = services;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(securityHeaders);

  // healthcheck minimale locale/Docker: risponde sempre 200 anche con whitelist IP attiva, zero dati sensibili
  app.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  // pubblici: servono ai nodi delle sedi, da qualsiasi indirizzo
  app.use(agentScriptRoutes(services));
  app.use('/api', agentReportRoutes({ ...services, onReport: poller.recheck }));
  // API di integrazione in sola lettura (/api/v1/status e /metrics): protette rigorosamente da Bearer API Key
  app.use(integrationRoutes(services));

  // per chi si collega da mobile/4G o è rimasto fuori: risponde solo a chi ha il codice del link
  app.use(
    accessRecoveryRoutes({ access, auth, twoFactor: services.twoFactor, audit: services.audit, config }),
  );
  // ingressi revocabili per TV Wallboard (/tv/TOKEN) e Tecnico sola lettura (/vista/TOKEN)
  app.use(viewerEntryRoutes({ viewerTokens: services.viewerTokens, auth, audit: services.audit }));

  // da qui in giù è il pannello (i cookie viewer validi e revocabili possono aprire la vista concessa)
  const ipGate = onlyFrom(access.allows);
  app.use((req, res, next) => (auth.viewerOf?.(req) ? next() : ipGate(req, res, next)));

  const requireAdmin = auth.requireAdmin || ((_req, _res, next) => next());
  const api = express.Router();
  api.use(requireSameOriginJson({ publicUrl: config.publicUrl }));
  api.post('/backup/restore', auth.requireAuth, requireAdmin, express.json({ limit: RESTORE_BODY_LIMIT }));
  api.use(express.json({ limit: '100kb' }));
  api.use(authRoutes({ auth, demo: config.demoMode, audit: services.audit }));
  api.use(auth.requireAuth);
  api.use(overviewRoutes({ ...services, auth }));
  api.use(serverRoutes({ ...services, auth }));
  api.use(requireAdmin, agentFleetRoutes({ ...services, auth }));
  api.use(requireAdmin, updateRoutes(services));
  api.use(requireAdmin, backupRoutes({ ...services, auth }));
  api.use(requireAdmin, notificationRoutes(services));
  api.use(
    requireAdmin,
    accessRoutes({
      access,
      twoFactor: services.twoFactor,
      viewerTokens: services.viewerTokens,
      apiKeys: services.apiKeys,
      audit: services.audit,
      auth,
      config,
    }),
  );
  api.use((_req, res) => res.status(404).json({ error: 'Endpoint inesistente' }));
  app.use('/api', api);

  if (fs.existsSync(webDist)) {
    // Asset con hash nel nome generati da Vite: cache lunga immutabile per apertura istantanea (anche in 4G)
    app.use(
      '/assets',
      express.static(path.join(webDist, 'assets'), { index: false, maxAge: '365d', immutable: true }),
    );
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/|agent\/).*/, (_req, res) => {
      res.set('Cache-Control', 'no-store');
      res.sendFile('index.html', { root: webDist });
    });
  }

  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Richiesta troppo grande' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON non valido' });
    const requestId = crypto.randomBytes(4).toString('hex');
    log.error(`[req=${requestId}]`, err.stack || err);
    res.status(500).json({ error: 'Errore interno', requestId });
  });

  return app;
}
