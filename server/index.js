import path from 'node:path';
import { config } from './config.js';
import { createAuth } from './security/auth.js';
import { createApp } from './app.js';
import { startPoller } from './core/poller.js';
import { startAutoBackup } from './core/backup.js';
import { openDocuments, flushDocuments } from './lib/store.js';
import { log } from './lib/log.js';

async function main() {
  if (config.demoMode && !process.env.DATA_DIR) config.dataDir = path.resolve('./data-demo');

  // tutti i dati vengono letti (e se serve aggiornati di formato) prima di partire: con un file
  // danneggiato ProxPulse si ferma invece di ripartire vuoto e sovrascriverlo
  const broken = openDocuments();
  if (broken.length) {
    for (const msg of broken) log.error(`Dati non leggibili: ${msg}`);
    log.error(
      `Il file è stato lasciato com'è in ${config.dataDir}. Ripristina l'ultimo backup ` +
        '(bash deploy/install-vps.sh --restore FILE.ppbak oppure node server/cli/backup.js restore FILE) ' +
        'o correggi il file, poi riavvia ProxPulse.',
    );
    process.exit(1);
  }

  if (config.demoMode) {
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
    flushDocuments();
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
