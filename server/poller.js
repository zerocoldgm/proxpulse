import { config } from './config.js';
import { listServersWithSecret } from './store.js';
import { collectPve } from './proxmox/pve.js';
import { collectPbs } from './proxmox/pbs.js';
import { evaluate } from './health.js';
import { notify } from './notify.js';
import { getHwRaid, forgetServer } from './agent/store.js';

/** Ultimo snapshot per server (id -> snapshot). */
const snapshots = new Map();
/** Problemi attivi (chiave -> issue con firstSeen) e storico eventi. */
const activeIssues = new Map();
const history = [];
const HISTORY_MAX = 500;
let collectors = { pve: collectPve, pbs: collectPbs };
let timer = null;
let running = false;

export function setCollectors(c) {
  collectors = c;
}

function emptySnapshot(server) {
  return {
    id: server.id,
    name: server.name,
    type: server.type,
    host: server.host,
    port: server.port,
    enabled: server.enabled !== false,
    reachable: false,
    error: null,
    lastCheck: null,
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
  };
}

export async function checkServer(server) {
  const base = emptySnapshot(server);
  try {
    const data = await collectors[server.type](server);
    Object.assign(base, data, { reachable: true });
  } catch (err) {
    base.error = err.message || String(err);
  }
  base.lastCheck = new Date().toISOString();
  base.hwraid = getHwRaid(server.id);
  const { status, issues } = evaluate(base);
  base.status = status;
  base.issues = issues;
  return base;
}

function trackIssues(server, snap) {
  const events = [];
  const now = new Date().toISOString();
  const prev = snapshots.get(server.id);
  const keys = new Set();
  for (const issue of snap.issues) {
    if (issue.severity === 'info') continue;
    const key = `${server.id}|${issue.category}|${issue.id || issue.message.replace(/\d+%/g, '')}`;
    keys.add(key);
    if (!activeIssues.has(key)) {
      const entry = { ...issue, key, serverId: server.id, server: server.name, firstSeen: now };
      activeIssues.set(key, entry);
      // Al primo giro dopo l'avvio non notifichiamo per evitare raffiche
      if (prev) events.push({ ...entry, kind: 'open' });
    }
    Object.assign(activeIssues.get(key), issue, { lastSeen: now });
  }
  for (const [key, entry] of activeIssues) {
    if (entry.serverId === server.id && !keys.has(key)) {
      activeIssues.delete(key);
      events.push({ ...entry, kind: 'resolved', severity: 'ok', message: `Risolto: ${entry.message}`, resolvedAt: now });
    }
  }
  for (const e of events) {
    history.unshift({ at: now, ...e });
  }
  history.length = Math.min(history.length, HISTORY_MAX);
  return events;
}

export async function pollAll() {
  if (running) return;
  running = true;
  try {
    const servers = listServersWithSecret().filter((s) => s.enabled !== false);
    const ids = new Set(servers.map((s) => s.id));
    for (const id of snapshots.keys()) if (!ids.has(id)) forget(id);
    const results = await Promise.all(
      servers.map(async (s) => {
        const snap = await checkServer(s);
        const events = trackIssues(s, snap);
        snapshots.set(s.id, snap);
        return events;
      }),
    );
    await notify(results.flat());
  } catch (err) {
    console.error('[poller]', err);
  } finally {
    running = false;
  }
}

export async function pollOne(id) {
  const s = listServersWithSecret().find((x) => x.id === id);
  if (!s) return null;
  const snap = await checkServer(s);
  const events = trackIssues(s, snap);
  snapshots.set(s.id, snap);
  notify(events).catch(() => {});
  return snap;
}

/** Ricalcola subito lo stato quando arriva un report dell'agent (senza interrogare Proxmox). */
export function refreshHwRaid(server) {
  const snap = snapshots.get(server.id);
  if (!snap) return;
  const next = { ...snap, hwraid: getHwRaid(server.id) };
  const { status, issues } = evaluate(next);
  next.status = status;
  next.issues = issues;
  const events = trackIssues(server, next);
  snapshots.set(server.id, next);
  notify(events).catch(() => {});
}

export function forget(id, { agent = false } = {}) {
  if (agent) forgetServer(id);
  snapshots.delete(id);
  for (const [k, v] of activeIssues) if (v.serverId === id) activeIssues.delete(k);
}

export function getSnapshots() {
  return [...snapshots.values()];
}

export function getSnapshot(id) {
  return snapshots.get(id) || null;
}

export function getActiveIssues() {
  return [...activeIssues.values()];
}

export function getHistory() {
  return history;
}

export function startPoller() {
  pollAll();
  timer = setInterval(pollAll, config.pollIntervalSec * 1000);
  return () => clearInterval(timer);
}
