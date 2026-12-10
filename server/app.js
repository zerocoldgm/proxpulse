import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { securityHeaders, requireSameOriginJson } from './security/http.js';
import { authRoutes } from './routes/auth.js';
import { agentScriptRoutes, agentReportRoutes } from './routes/agent.js';
import { serverRoutes } from './routes/servers.js';
import { overviewRoutes } from './routes/overview.js';
import { backupRoutes } from './routes/backup.js';
import { notificationRoutes } from './routes/notifications.js';
import { log } from './lib/log.js';

const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/dist');

/**
 * Costruisce l'applicazione Express. Ordine dei middleware:
 * header di sicurezza → endpoint pubblici (script e report agent) → controllo origine/JSON
 * → login → autenticazione → API protette → frontend.
 */
export function createApp({ auth, services }) {
  const { config, poller } = services;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(securityHeaders);

  app.use(agentScriptRoutes());

  const api = express.Router();
  api.use(
    agentReportRoutes({
      ...services,
      onReport: (id) => poller.pollOne(id).catch((err) => log.error('[agent]', err.message)),
    }),
  );
  api.use(express.json({ limit: '100kb' }));
  api.use(requireSameOriginJson);
  api.use(authRoutes({ auth, demo: config.demoMode }));
  api.use(auth.requireAuth);
  api.use(serverRoutes(services));
  api.use(overviewRoutes(services));
  api.use(backupRoutes({ ...services, auth }));
  api.use(notificationRoutes(services));
  api.use((_req, res) => res.status(404).json({ error: 'Endpoint inesistente' }));
  app.use('/api', api);

  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/|agent\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
  }

  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Richiesta troppo grande' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON non valido' });
    log.error(err.stack || err);
    res.status(500).json({ error: 'Errore interno' });
  });

  return app;
}
