import { config } from '../config.js';
import { listServersWithSecrets, getServerWithSecret } from './servers.js';
import { evaluate } from './health.js';
import { notify } from './notify.js';
import { collectPve } from '../collectors/pve.js';
import { collectPbs } from '../collectors/pbs.js';
import { createReportApi } from '../agent/transport.js';
import { getNodeReports, getHwRaid } from '../agent/reports.js';
import { AGENT_VERSION } from '../agent/report.js';
import { log } from '../lib/log.js';

/** Ultimo snapshot per server, problemi attivi e storico eventi (in memoria). */
const snapshots = new Map();
const activeIssues = new Map();
const history = [];
const HISTORY_MAX = 500;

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

export async function checkServer(server) {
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
  const { status, issues } = evaluate(snap);
  snap.status = status;
  snap.issues = issues;
  return snap;
}

function trackIssues(server, snap) {
  const events = [];
  const now = new Date().toISOString();
  const isFirstCheck = !snapshots.has(server.id);
  const keys = new Set();
  for (const issue of snap.issues) {
    if (issue.severity === 'info') continue;
    const key = `${server.id}|${issue.category}|${issue.id || issue.message.replace(/\d+%/g, '')}`;
    keys.add(key);
    if (!activeIssues.has(key)) {
      const entry = { ...issue, key, serverId: server.id, server: server.name, firstSeen: now };
      activeIssues.set(key, entry);
      // al primo controllo dopo l'avvio non notifichiamo, per evitare raffiche
      if (!isFirstCheck) events.push({ ...entry, kind: 'open' });
    }
    Object.assign(activeIssues.get(key), issue, { lastSeen: now });
  }
  for (const [key, entry] of activeIssues) {
    if (entry.serverId === server.id && !keys.has(key)) {
      activeIssues.delete(key);
      events.push({
        ...entry,
        kind: 'resolved',
        severity: 'ok',
        message: `Risolto: ${entry.message}`,
        resolvedAt: now,
      });
    }
  }
  for (const e of events) history.unshift({ at: now, ...e });
  history.length = Math.min(history.length, HISTORY_MAX);
  return events;
}

async function update(server) {
  const snap = await checkServer(server);
  const events = trackIssues(server, snap);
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
    await notify(events);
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
  for (const [k, v] of activeIssues) if (v.serverId === id) activeIssues.delete(k);
}

export const getSnapshot = (id) => snapshots.get(id) || null;
export const getActiveIssues = () => [...activeIssues.values()];
export const getHistory = () => history;

export function startPoller() {
  pollAll();
  const timer = setInterval(pollAll, config.pollIntervalSec * 1000);
  return () => clearInterval(timer);
}
