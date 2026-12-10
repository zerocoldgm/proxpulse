import { fullName } from '../../shared/servers.js';
import { evaluate } from './health.js';
import { collectPve } from '../collectors/pve.js';
import { collectPbs } from '../collectors/pbs.js';
import { createReportApi } from '../agent/transport.js';
import { AGENT_VERSION } from '../agent/report.js';
import { log } from '../lib/log.js';

const COLLECTORS = { pve: collectPve, pbs: collectPbs };

function emptySnapshot(server) {
  return {
    id: server.id,
    name: server.name,
    site: server.site || '',
    type: server.type,
    mode: server.mode,
    host: server.host || null,
    port: server.port || null,
    enabled: server.enabled !== false,
    reachable: false,
    awaitingAgent: false,
    error: null,
    lastCheck: null,
    lastReportAt: null,
    latencyMs: null,
    version: null,
    cluster: null,
    nodes: [],
    disks: [],
    pools: [],
    storages: [],
    guests: null,
    backups: null,
    failedTasks: [],
    ceph: null,
    warnings: [],
    hwraid: [],
    agentNodes: [],
    outdatedAgents: [],
  };
}

const fmtTime = (iso) =>
  new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });

/**
 * Problemi che non si possono verificare con questo controllo: tutti se il server non risponde,
 * altrimenti quelli dei nodi spenti o che non inviano dati.
 */
function unseenCheck(snap) {
  if (!snap.reachable) return (entry) => entry.id !== 'offline';
  const blind = new Set([
    ...snap.nodes.filter((n) => !n.online).map((n) => n.name),
    ...snap.agentNodes.filter((a) => a.stale).map((a) => a.node),
  ]);
  return (entry) => entry.category !== 'node' && entry.category !== 'agent' && blind.has(entry.node);
}

/**
 * Ciclo di controllo: legge i dati di ogni server, ne valuta la salute, aggiorna avvisi e storico
 * e manda le notifiche. `collectors` cambia solo nei test (server Proxmox finti).
 */
export function createPoller({
  config,
  servers,
  alerts,
  maintenance,
  systemIssues,
  metrics,
  reports,
  notifySettings,
  notifier,
  heartbeat,
  collectors = COLLECTORS,
}) {
  /** Ultimo snapshot per server (in memoria). */
  const snapshots = new Map();
  let running = false;

  /** Modalità agent: i dati arrivano dalla sede; offline se nessun nodo ha inviato di recente. */
  async function collectFromAgents(server, snap) {
    const received = reports.getNodeReports(server.id).filter((r) => r.api);
    snap.agentNodes = received.map(({ node, receivedAt, stale, agentVersion }) => ({
      node,
      receivedAt,
      stale,
      agentVersion,
    }));
    snap.outdatedAgents = received.filter((r) => r.agentVersion < AGENT_VERSION).map((r) => r.node);
    if (!received.length) {
      snap.awaitingAgent = true;
      throw new Error("In attesa del primo invio: installa l'agent sul server della sede");
    }
    const last = received
      .map((r) => r.receivedAt)
      .sort()
      .at(-1);
    snap.lastReportAt = last;
    const fresh = received.filter((r) => !r.stale);
    if (!fresh.length) {
      throw new Error(
        `nessun dato dal ${fmtTime(last)} (server spento o connessione internet della sede assente)`,
      );
    }
    const api = createReportApi(fresh);
    return collectors[server.type](server, { api, nodeName: fresh[0].node });
  }

  /**
   * Controlla un server e ne valuta lo stato. Con `history` (le sedi vere, non le prove del form)
   * registra anche lo storico di spazio e usura e calcola le previsioni di riempimento.
   */
  async function checkServer(server, { history = false } = {}) {
    const snap = emptySnapshot(server);
    try {
      const data =
        server.mode === 'agent'
          ? await collectFromAgents(server, snap)
          : await collectors[server.type](server);
      Object.assign(snap, data, { reachable: true });
      if (server.mode === 'agent') snap.latencyMs = null;
    } catch (err) {
      snap.error = err.message || String(err);
    }
    snap.lastCheck = new Date().toISOString();
    snap.hwraid = reports.getHwRaid(server.id);
    snap.backupIgnore = server.backupIgnore || [];
    if (history && snap.reachable) {
      metrics.record(server.id, snap);
      snap.forecasts = metrics.spaceForecasts(server.id);
    }
    const { status, issues } = evaluate(snap, config.thresholds);
    snap.status = status;
    snap.issues = issues;
    return snap;
  }

  async function update(server) {
    const snap = await checkServer(server, { history: true });
    const events = alerts.trackIssues({ id: server.id, name: fullName(server) }, snap.issues, {
      unseen: unseenCheck(snap),
      muted: maintenance.inMaintenance(server.id),
    });
    snapshots.set(server.id, snap);
    return events;
  }

  async function pollAll() {
    if (running) return;
    running = true;
    try {
      const enabled = servers.listServersWithSecrets().filter((s) => s.enabled !== false);
      const ids = new Set(enabled.map((s) => s.id));
      for (const id of snapshots.keys()) if (!ids.has(id)) forget(id);
      const events = (await Promise.all(enabled.map(update))).flat();
      events.push(
        ...systemIssues.trackSystemIssues(),
        ...alerts.releaseMaintenance(maintenance.inMaintenance),
        ...alerts.dueReminders(notifySettings.reminderHours(), new Date(), maintenance.inMaintenance),
      );
      await notifier.notify(events);
      heartbeat.beat();
    } catch (err) {
      log.error('[poller]', err.stack || err);
    } finally {
      running = false;
    }
  }

  /** Ricontrolla subito un server (dopo una modifica o un report dell'agent). */
  async function pollOne(id) {
    const server = servers.getServerWithSecret(id);
    if (!server || server.enabled === false) return null;
    const events = await update(server);
    notifier.notify(events).catch((err) => log.error('[notify]', err.message));
    return snapshots.get(id);
  }

  function forget(id) {
    snapshots.delete(id);
    alerts.forgetServer(id);
  }

  const getSnapshot = (id) => snapshots.get(id) || null;

  function start() {
    pollAll();
    const timer = setInterval(pollAll, config.pollIntervalSec * 1000);
    return () => clearInterval(timer);
  }

  return {
    checkServer,
    pollAll,
    pollOne,
    forget,
    getSnapshot,
    start,
  };
}
