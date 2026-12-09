import path from 'node:path';
import { config } from '../config.js';
import { readJson, writeJsonAtomic } from '../lib/files.js';
import { hasHwRaid } from './hwraid.js';

/**
 * Ultimo report ricevuto da ogni nodo: serverId -> Map(node -> report).
 * Salvato su disco (data/agent-state.json) così dopo un riavvio i dati restano visibili.
 */
let reports = null;
let saveTimer = null;
const file = () => path.join(config.dataDir, 'agent-state.json');

function load() {
  if (reports) return reports;
  reports = new Map();
  const raw = readJson(file(), {});
  for (const [id, nodes] of Object.entries(raw)) reports.set(id, new Map(Object.entries(nodes)));
  return reports;
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const obj = {};
    for (const [id, nodes] of load()) obj[id] = Object.fromEntries(nodes);
    writeJsonAtomic(file(), obj);
  }, 2000);
  saveTimer.unref();
}

const isStale = (r) =>
  Date.now() - new Date(r.receivedAt).getTime() > config.thresholds.agentStaleMin * 60 * 1000;

export function storeReport(serverId, report, receivedAt = new Date()) {
  const entry = { ...report, receivedAt: receivedAt.toISOString() };
  if (!load().has(serverId)) load().set(serverId, new Map());
  load().get(serverId).set(entry.node, entry);
  scheduleSave();
  return entry;
}

/** Report di tutti i nodi di un server, con il flag `stale` calcolato adesso. */
export function getNodeReports(serverId) {
  const nodes = load().get(serverId);
  if (!nodes) return [];
  return [...nodes.values()]
    .map((r) => ({ ...r, stale: isStale(r) }))
    .sort((a, b) => a.node.localeCompare(b.node));
}

/** Dati RAID hardware/mdadm per la UI e i controlli (solo nodi che ne hanno). */
export function getHwRaid(serverId) {
  return getNodeReports(serverId)
    .filter((r) => hasHwRaid(r.hw))
    .map((r) => ({
      node: r.node,
      receivedAt: r.receivedAt,
      stale: r.stale,
      agentVersion: r.agentVersion,
      ...r.hw,
    }));
}

export function removeNodeReport(serverId, node) {
  if (load().get(serverId)?.delete(node)) scheduleSave();
}

export function forgetServerReports(serverId) {
  if (load().delete(serverId)) scheduleSave();
}

export function _resetForTests() {
  reports = null;
}
