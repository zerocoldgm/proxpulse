import path from 'node:path';
import { config } from './config.js';
import { createAuth } from './security/auth.js';
import { createApp } from './app.js';
import { startPoller } from './core/poller.js';
import { startAutoBackup } from './core/backup.js';
import { flushMetrics } from './core/metrics.js';
import { log } from './lib/log.js';

async function main() {
  if (config.demoMode) {
    if (!process.env.DATA_DIR) config.dataDir = path.resolve('./data-demo');
    const demo = await import('./demo/index.js');
    demo.start();
    log.warn('MODALITÀ DEMO: dati simulati, nessuna connessione reale');
  }

  const auth = await createAuth({
    ...config.auth,
    production: config.production,
    disabled: config.demoMode && !config.auth.password && !config.auth.passwordHash,
  });

  const app = createApp({ auth });
  const server = app.listen(config.port, config.host, () => {
    log.info(
      `ProxPulse in ascolto su ${config.host}:${config.port} (controllo ogni ${config.pollIntervalSec}s)`,
    );
  });
  const stopPoller = startPoller();
  const stopBackups = startAutoBackup();

  const shutdown = (signal) => {
    log.info(`${signal} ricevuto, arresto…`);
    stopPoller();
    stopBackups();
    flushMetrics();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  log.error(`Avvio fallito: ${err.message}`);
  process.exit(1);
});
