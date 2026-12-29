import { log } from './lib/log.js';

async function main() {
  // le impostazioni vengono lette qui: un valore non valido in .env ferma l'avvio con un messaggio chiaro
  const { config } = await import('./config.js');
  const { createAuth } = await import('./security/auth.js');
  const { createApp } = await import('./app.js');
  const { createServices } = await import('./services.js');

  // tutti i dati vengono letti (e se serve aggiornati di formato) prima di partire: con un file
  // danneggiato ProxPulse si ferma invece di ripartire vuoto e sovrascriverlo
  // nella demo i dati simulati arrivano subito: niente attesa iniziale prima di aprire gli avvisi
  const services = createServices({ config, ...(config.demoMode ? { startedAt: 0 } : {}) });
  const broken = services.store.open();
  if (broken.length) {
    for (const msg of broken) log.error(`Dati non leggibili: ${msg}`);
    log.error(
      `Il file è stato lasciato com'è in ${config.dataDir}. Ripristina l'ultimo backup ` +
        '(bash deploy/install-vps.sh --restore FILE.ppbak oppure node server/cli/backup.js restore FILE) ' +
        'o correggi il file, poi riavvia ProxPulse.',
    );
    process.exit(1);
  }

  const auth = await createAuth({
    ...config.auth,
    production: config.production,
    disabled: config.demoMode && !config.auth.password && !config.auth.passwordHash,
    twoFactor: services.twoFactor,
    viewerTokens: services.viewerTokens,
  });

  if (config.demoMode) {
    const demo = await import('./demo/index.js');
    demo.start(services);
    log.warn('MODALITÀ DEMO: dati simulati, nessuna connessione reale');
  }

  const app = createApp({ auth, services });
  const server = app.listen(config.port, config.host, () => {
    log.info(
      `ProxPulse in ascolto su ${config.host}:${config.port} (controllo ogni ${config.pollIntervalSec}s)`,
    );
    const { restricted, fixed, entries } = services.access.describe();
    if (restricted) log.info(`Pannello raggiungibile solo da: ${[...fixed, ...entries].join(', ')}`);
  });
  // Protezione contro connessioni lente / socket appesi (Slowloris) senza disturbare SSE live
  server.headersTimeout = 15_000;
  server.requestTimeout = 60_000;
  server.keepAliveTimeout = 65_000;
  const stopPoller = services.poller.start();
  const stopBackups = services.backups.start();

  let stopping = false;
  const shutdown = (reason, code = 0) => {
    if (stopping) return;
    stopping = true;
    log.info(`${reason}, arresto…`);
    stopPoller();
    stopBackups();
    services.diagnostics?.stop?.();
    services.events.closeAll();
    try {
      services.store.flush();
    } catch (err) {
      log.error(`Salvataggio dei dati non riuscito: ${err.message}`);
    }
    server.close(() => process.exit(code));
    setTimeout(() => process.exit(code), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM ricevuto'));
  process.on('SIGINT', () => shutdown('SIGINT ricevuto'));
  // Un errore che nessuno ha gestito lascia ProxPulse in uno stato non affidabile: lo registra,
  // salva i dati e si ferma; Docker lo riavvia (restart: unless-stopped).
  const fatal = (err) => {
    log.error('Errore imprevisto:', err?.stack || err);
    shutdown('Errore imprevisto', 1);
  };
  process.on('uncaughtException', fatal);
  process.on('unhandledRejection', fatal);
}

main().catch((err) => {
  log.error(`Avvio fallito: ${err.message}`);
  process.exit(1);
});
