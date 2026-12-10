import { config } from '../config.js';
import { listServersWithSecrets, getServerWithSecret } from './servers.js';
import { fullName } from '../../shared/servers.js';
import { evaluate } from './health.js';
import { notify } from '../notify/index.js';
import { reminderHours } from '../notify/settings.js';
import { beat } from '../notify/heartbeat.js';
import { trackIssues, dueReminders, releaseMaintenance, forgetServer } from './alerts.js';
import { inMaintenance } from './maintenance.js';
import { trackSystemIssues } from './system-issues.js';
import { record, spaceForecasts } from './metrics.js';
import { collectPve } from '../collectors/pve.js';
import { collectPbs } from '../collectors/pbs.js';
import { createReportApi } from '../agent/transport.js';
import { getNodeReports, getHwRaid } from '../agent/reports.js';
import { AGENT_VERSION } from '../agent/report.js';
import { log } from '../lib/log.js';

/** Ultimo snapshot per server (in memoria). */
const snapshots = new Map();

let collectors = { pve: collectPve, pbs: collectPbs };
let running = false;

/** Permette alla modalità demo di sostituire i collector diretti. */
export function setCollectors(c) {
  collectors = c;
}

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

/** Modalità agent: i dati arrivano dalla sede; offline se nessun nodo ha inviato di recente. */
async function collectFromAgents(server, snap) {
  const reports = getNodeReports(server.id).filter((r) => r.api);
  snap.agentNodes = reports.map(({ node, receivedAt, stale, agentVersion }) => ({
    node,
    receivedAt,
    stale,
    agentVersion,
  }));
  snap.outdatedAgents = reports.filter((r) => r.agentVersion < AGENT_VERSION).map((r) => r.node);
  if (!reports.length) {
    snap.awaitingAgent = true;
    throw new Error("In attesa del primo invio: installa l'agent sul server della sede");
  }
  const last = reports
    .map((r) => r.receivedAt)
    .sort()
    .at(-1);
  snap.lastReportAt = last;
  const fresh = reports.filter((r) => !r.stale);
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
export async function checkServer(server, { history = false } = {}) {
  const snap = emptySnapshot(server);
  try {
    const data =
      server.mode === 'agent' ? await collectFromAgents(server, snap) : await collectors[server.type](server);
    Object.assign(snap, data, { reachable: true });
    if (server.mode === 'agent') snap.latencyMs = null;
  } catch (err) {
    snap.error = err.message || String(err);
  }
  snap.lastCheck = new Date().toISOString();
  snap.hwraid = getHwRaid(server.id);
  snap.backupIgnore = server.backupIgnore || [];
  if (history && snap.reachable) {
    record(server.id, snap);
    snap.forecasts = spaceForecasts(server.id);
  }
  const { status, issues } = evaluate(snap);
  snap.status = status;
  snap.issues = issues;
  return snap;
}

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

async function update(server) {
  const snap = await checkServer(server, { history: true });
  const events = trackIssues({ id: server.id, name: fullName(server) }, snap.issues, {
    unseen: unseenCheck(snap),
    muted: inMaintenance(server.id),
  });
  snapshots.set(server.id, snap);
  return events;
}

export async function pollAll() {
  if (running) return;
  running = true;
  try {
    const servers = listServersWithSecrets().filter((s) => s.enabled !== false);
    const ids = new Set(servers.map((s) => s.id));
    for (const id of snapshots.keys()) if (!ids.has(id)) forget(id);
    const events = (await Promise.all(servers.map(update))).flat();
    events.push(
      ...trackSystemIssues(),
      ...releaseMaintenance(inMaintenance),
      ...dueReminders(reminderHours(), new Date(), inMaintenance),
    );
    await notify(events);
    beat();
  } catch (err) {
    log.error('[poller]', err.stack || err);
  } finally {
    running = false;
  }
}

/** Ricontrolla subito un server (dopo una modifica o un report dell'agent). */
export async function pollOne(id) {
  const server = getServerWithSecret(id);
  if (!server || server.enabled === false) return null;
  const events = await update(server);
  notify(events).catch((err) => log.error('[notify]', err.message));
  return snapshots.get(id);
}

export function forget(id) {
  snapshots.delete(id);
  forgetServer(id);
}

export const getSnapshot = (id) => snapshots.get(id) || null;

export function startPoller() {
  pollAll();
  const timer = setInterval(pollAll, config.pollIntervalSec * 1000);
  return () => clearInterval(timer);
}
