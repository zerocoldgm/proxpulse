import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { parseReport } from './parse.js';

/** serverId -> Map(node -> report normalizzato) */
let reports = null;
let saveTimer = null;
const file = () => path.join(config.dataDir, 'agent-state.json');

function load() {
  if (reports) return reports;
  reports = new Map();
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8'));
    for (const [id, nodes] of Object.entries(raw)) reports.set(id, new Map(Object.entries(nodes)));
  } catch {
    /* primo avvio */
  }
  return reports;
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const obj = {};
    for (const [id, nodes] of load()) obj[id] = Object.fromEntries(nodes);
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(file() + '.tmp', JSON.stringify(obj));
    fs.renameSync(file() + '.tmp', file());
  }, 2000);
}

export function ingestReport(serverId, text) {
  const parsed = parseReport(text);
  const entry = { ...parsed, receivedAt: new Date().toISOString() };
  if (!load().has(serverId)) load().set(serverId, new Map());
  load().get(serverId).set(parsed.node, entry);
  scheduleSave();
  return entry;
}

/** Report dei nodi di un server, con il flag "stale" calcolato adesso. */
export function getHwRaid(serverId) {
  const nodes = load().get(serverId);
  if (!nodes) return [];
  const limit = config.thresholds.agentStaleMin * 60 * 1000;
  return [...nodes.values()]
    .map((r) => ({ ...r, stale: Date.now() - new Date(r.receivedAt).getTime() > limit }))
    .sort((a, b) => a.node.localeCompare(b.node));
}

export function removeAgentNode(serverId, node) {
  const nodes = load().get(serverId);
  if (nodes?.delete(node)) scheduleSave();
}

export function forgetServer(serverId) {
  if (load().delete(serverId)) scheduleSave();
}

/** Risposta testuale mostrata nel terminale durante l'installazione. */
export function describeReport(server, r) {
  const lines = [`✓ Collegato a ProxPulse: nodo "${r.node}" del server "${server.name}"`];
  if (!r.controllers.length && !r.missingTools.length) {
    lines.push('  Nessun controller RAID hardware né RAID mdadm rilevato su questo nodo.');
    lines.push('  (Se usi ZFS è normale: il suo stato è già letto tramite le API Proxmox.)');
  }
  for (const c of r.controllers) {
    lines.push(`  Controller: ${c.model}${c.serial ? ` (S/N ${c.serial})` : ''} — ${c.state || 'OK'}`);
  }
  if (r.arrays.length) {
    const bad = r.arrays.filter((a) => a.health !== 'ok').length;
    lines.push(`  Array RAID: ${r.arrays.length}${bad ? ` (${bad} con problemi!)` : ', tutti OK'}`);
  }
  if (r.drives.length) {
    const bad = r.drives.filter((d) => d.health !== 'ok').length;
    lines.push(`  Dischi: ${r.drives.length}${bad ? ` (${bad} con problemi!)` : ', tutti OK'}`);
  }
  for (const m of r.missingTools) {
    lines.push('');
    lines.push(`⚠ Rilevato controller ${m.vendor} (${m.description}) ma manca lo strumento "${m.tool}".`);
    lines.push(`  ${m.hint}`);
  }
  for (const e of r.errors) lines.push(`⚠ ${e}`);
  return lines.join('\n') + '\n';
}
