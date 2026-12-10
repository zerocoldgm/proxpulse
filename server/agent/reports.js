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

const PRODUCT = { pve: 'Proxmox VE', pbs: 'Proxmox Backup Server' };
/** Nodi del cluster visti da un report (null se il dato manca o non è coerente). */
const nodeNames = (r) => {
  const list = r.api?.['/nodes']?.data;
  const names = Array.isArray(list) ? list.map((n) => n?.node).filter(Boolean) : [];
  return names.includes(r.node) ? names : null;
};

/**
 * Lo stesso comando usato su server diversi mescolerebbe i loro dati: un Backup Server sul token
 * di un Proxmox VE (o viceversa), due Backup Server, o un nodo fuori dal cluster degli altri.
 * Restituisce il motivo del rifiuto o null. Contano solo i nodi che stanno inviando dati adesso,
 * così un server sostituito o rinominato viene accettato dopo pochi minuti.
 */
export function reportConflict(serverId, report) {
  if (!report.product) return null;
  const others = getNodeReports(serverId).filter((r) => !r.stale && r.product && r.node !== report.node);
  if (!others.length) return null;
  const other = others.find((r) => r.product !== report.product);
  const fix =
    'Per collegarlo aggiungi un nuovo server nella sede dal pannello ProxPulse e usa il suo comando. ' +
    'Se invece hai sostituito o rinominato il server, attendi qualche minuto e riprova.';
  if (other)
    return `Questo comando appartiene al server ${PRODUCT[other.product]} "${other.node}", non a un ${PRODUCT[report.product]}. ${fix}`;
  if (report.product === 'pbs')
    return `Questo comando è già usato dal Backup Server "${others[0].node}": ogni Backup Server ha il suo. ${fix}`;
  const mine = nodeNames(report);
  const foreign = others.find((r) => {
    const theirs = nodeNames(r);
    return mine && theirs && !mine.includes(r.node) && !theirs.includes(report.node);
  });
  if (foreign)
    return `Il nodo "${report.node}" non fa parte del cluster del nodo "${foreign.node}": un server Proxmox VE separato ha il suo comando. ${fix}`;
  return null;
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
