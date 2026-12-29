import path from 'node:path';
import { config as envConfig } from './config.js';
import { createStore } from './lib/store.js';
import { createCrypto } from './security/crypto.js';
import { createSettings } from './core/settings.js';
import { createAccess } from './core/access.js';
import { createTwoFactor } from './core/two-factor.js';
import { createViewerTokens } from './core/viewer-tokens.js';
import { createApiKeys } from './core/api-keys.js';
import { createThresholds } from './core/thresholds.js';
import { createDiagnostics } from './core/diagnostics.js';
import { createAgentUpdates } from './core/agent-updates.js';
import { createReleaseChecker } from './core/release.js';
import { createServers } from './core/servers.js';
import { createEnrollment } from './core/enrollment.js';
import { createAlerts } from './core/alerts.js';
import { createDiskRadar } from './core/disk-radar.js';
import { createEvents } from './core/events.js';
import { createMaintenance } from './core/maintenance.js';
import { createAuditLog } from './core/audit.js';
import { createSla } from './core/sla.js';
import { createSystemIssues } from './core/system-issues.js';
import { createMetrics } from './core/metrics.js';
import { createPoller } from './core/poller.js';
import { createLifecycle } from './core/lifecycle.js';
import { createOffsite } from './core/offsite.js';
import { createBackups } from './core/backup.js';
import { createReports } from './agent/reports.js';
import { createNotifySettings } from './notify/settings.js';
import { createChannels } from './notify/channels.js';
import { createNotifier } from './notify/index.js';
import { createHeartbeat } from './notify/heartbeat.js';
import { createDigest } from './notify/digest.js';
import { summarize } from './core/summary.js';

/**
 * Tutti i servizi di ProxPulse per una cartella dei dati, creati insieme all'avvio.
 * Ognuno riceve ciò che gli serve: nessun modulo tiene dati in variabili globali, quindi due
 * istanze (per esempio due test che girano in parallelo) non si vedono a vicenda.
 *
 * Opzioni usate solo dai test:
 *   startedAt    avvio di ProxPulse (0 = nessun periodo di attesa per gli avvisi)
 *   collectors   lettura dei server in modalità API (server Proxmox finti)
 *   channels     canali di notifica (es. Telegram verso un server finto)
 *   retryDelays  attese tra i tentativi di invio delle notifiche
 */
export function createServices({
  config = envConfig,
  startedAt = Date.now(),
  collectors,
  channels = createChannels(),
  retryDelays,
} = {}) {
  const store = createStore({ dir: config.dataDir });
  const crypto = createCrypto({ dataDir: config.dataDir, secret: config.appSecret });
  const staleMin = config.thresholds.agentStaleMin;

  const settings = createSettings({ store });
  const access = createAccess({ settings, fixed: config.allowIps });
  const twoFactor = createTwoFactor({ settings, crypto });
  const viewerTokens = createViewerTokens({ settings });
  const apiKeys = createApiKeys({ settings });
  const thresholds = createThresholds({ settings, defaults: config.thresholds });
  const agentUpdates = createAgentUpdates({ settings });
  const release = createReleaseChecker({ settings, demo: config.demoMode });
  const servers = createServers({ store, crypto });
  const notifySettings = createNotifySettings({ store, crypto });
  const alerts = createAlerts({ store, staleMin, startedAt });
  const diskRadar = createDiskRadar({ store });
  const events = createEvents();
  const reports = createReports({ store, staleMin });
  const enrollment = createEnrollment({ store, crypto, servers, reports });
  const maintenance = createMaintenance({ settings, servers });
  const audit = createAuditLog({ store });
  const sla = createSla({ store });
  const systemIssues = createSystemIssues({ settings, alerts });
  const metrics = createMetrics({
    dir: path.join(config.dataDir, 'metrics'),
    thresholds: () => thresholds.get(),
  });
  store.onFlush(() => metrics.flushMetrics());

  const notifier = createNotifier({ notifySettings, channels, publicUrl: config.publicUrl, retryDelays });
  const heartbeat = createHeartbeat({ notifySettings });
  /** @type {{ current: ReturnType<typeof createPoller> | null }} */
  const pollerRef = { current: null };
  const digest = createDigest({
    settings,
    notifySettings,
    channels,
    publicUrl: config.publicUrl,
    getOverviewData: () => {
      const snaps = servers
        .listServers()
        .map((s) => pollerRef.current?.getSnapshot(s.id))
        .filter(Boolean);
      const slaById = {};
      for (const s of snaps) slaById[s.id] = sla.summary(s.id);
      return {
        servers: snaps,
        summary: summarize(snaps, thresholds.get()),
        thresholds: thresholds.get(),
        slaById,
      };
    },
  });
  const poller = createPoller({
    config,
    thresholds,
    servers,
    alerts,
    diskRadar,
    events,
    maintenance,
    systemIssues,
    metrics,
    reports,
    notifySettings,
    notifier,
    heartbeat,
    sla,
    digest,
    collectors,
  });
  pollerRef.current = poller;
  const lifecycle = createLifecycle({
    servers,
    poller,
    maintenance,
    metrics,
    reports,
    diskRadar,
    sla,
    agentUpdates,
  });
  const offsite = createOffsite({ store, crypto, settings, systemIssues, notifySettings, channels });
  const backups = createBackups({
    config,
    settings,
    servers,
    notifySettings,
    offsite,
    agentUpdates,
    thresholds,
    maintenance,
    systemIssues,
    poller,
    lifecycle,
  });
  const diagnostics = createDiagnostics({
    config,
    release,
    servers,
    reports,
    poller,
    alerts,
    events,
    thresholds,
    access,
    twoFactor,
    viewerTokens,
    apiKeys,
    backups,
    offsite,
    agentUpdates,
    maintenance,
  });

  return {
    config,
    store,
    settings,
    access,
    twoFactor,
    viewerTokens,
    apiKeys,
    thresholds,
    agentUpdates,
    release,
    servers,
    enrollment,
    notifySettings,
    channels,
    notifier,
    heartbeat,
    digest,
    alerts,
    diskRadar,
    events,
    reports,
    maintenance,
    audit,
    sla,
    systemIssues,
    metrics,
    poller,
    lifecycle,
    offsite,
    backups,
    diagnostics,
  };
}
