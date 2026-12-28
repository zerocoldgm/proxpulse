import { splitSections, parseKeyValues } from './sections.js';
import { parseHwRaid } from './hwraid.js';
import { list, num, text } from '../lib/clean.js';
import { parsePublicKey } from '../security/sshsig.js';

/** Versione dell'agent distribuita da questo ProxPulse: se un nodo ne usa una precedente, suggeriamo l'aggiornamento. */
export const AGENT_VERSION = 14;
/** Prima versione che sa aggiornarsi da sola sul nodo, con `proxpulse-agent update`. */
export const SELF_UPDATE_SINCE = 6;
/** @param {number} version versione dell'agent che ha inviato un report */
export const isOutdated = (version) => version < AGENT_VERSION;

/** Motivi per cui un nodo può rifiutare un aggiornamento proposto dal pannello. */
const UPDATE_ERRORS = ['download', 'signature', 'version'];

/** Interpreta l'output JSON di pvesh / proxmox-backup-debug; gli errori restano come messaggio. */
function parseApiSection(txt) {
  const start = txt.search(/[[{]/);
  if (start >= 0) {
    try {
      let data = JSON.parse(txt.slice(start));
      // alcune versioni restituiscono la risposta completa { data: ... }
      if (
        data &&
        typeof data === 'object' &&
        !Array.isArray(data) &&
        Object.keys(data).length === 1 &&
        'data' in data
      )
        data = data.data;
      return { data };
    } catch {
      /* non JSON: è un messaggio di errore */
    }
  }
  const trimmed = txt.trim();
  if (trimmed === '' || trimmed === 'null') return { data: null };
  return { error: text(trimmed.split('\n')[0]) || 'errore sconosciuto' };
}

/** Interpreta la sezione opzionale `disk_smart` (temperature e contatori SMART pre-guasto per disco). */
function parseDiskSmart(txt) {
  if (!txt) return {};
  const parsed = parseApiSection(txt);
  const out = Object.create(null);
  for (const item of list(parsed.data, 64)) {
    const dev = text(item.dev, 64);
    if (!/^\/dev\/[A-Za-z0-9._/-]+$/.test(dev)) continue;
    const temp = num(item.temp);
    const reallocated = num(item.reallocated);
    const pending = num(item.pending);
    const uncorrectable = num(item.uncorrectable);
    const mediaErrors = num(item.mediaErrors);
    const entry = {};
    if (temp !== null && temp >= -10 && temp <= 130) entry.temp = Math.round(temp);
    if (reallocated !== null && reallocated >= 0) entry.reallocated = Math.trunc(reallocated);
    if (pending !== null && pending >= 0) entry.pending = Math.trunc(pending);
    if (uncorrectable !== null && uncorrectable >= 0) entry.uncorrectable = Math.trunc(uncorrectable);
    if (mediaErrors !== null && mediaErrors >= 0) entry.mediaErrors = Math.trunc(mediaErrors);
    if (Object.keys(entry).length) out[dev] = entry;
  }
  return out;
}

/** Interpreta la sezione opzionale `ups` (NUT `upsc` o `apcaccess status`, 100% sola lettura). */
function parseUps(txt) {
  if (!txt || !txt.trim()) return null;
  const kv = new Map();
  let driver = '';
  for (const raw of txt.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('driver=')) {
      driver = line.slice(7).trim();
      continue;
    }
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim().toLowerCase();
    const v = line.slice(idx + 1).trim();
    if (k && v) kv.set(k, v);
  }
  const firstNum = (val) => {
    const m = String(val || '').match(/-?\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : null;
  };
  const isApc = driver === 'apcupsd' || kv.has('bcharge') || kv.has('timeleft');
  const statusRaw = text(isApc ? kv.get('status') : kv.get('ups.status'), 40).toUpperCase();
  if (!statusRaw && !kv.size) return null;
  const model = text(
    isApc ? kv.get('model') || kv.get('upsname') : kv.get('ups.model') || kv.get('device.model'),
    80,
  );
  const chargePct = firstNum(isApc ? kv.get('bcharge') : kv.get('battery.charge'));
  const loadPct = firstNum(isApc ? kv.get('loadpct') : kv.get('ups.load'));
  const runtimeRaw = firstNum(isApc ? kv.get('timeleft') : kv.get('battery.runtime'));
  const runtimeMin =
    runtimeRaw === null ? null : Math.max(0, Math.round(isApc ? runtimeRaw : runtimeRaw / 60));

  const onBattery = /\b(OB|ONBATT|ON BATTERY)\b/.test(statusRaw);
  const lowBattery = /\b(LB|LOWBATT|LOW BATTERY)\b/.test(statusRaw);
  const health =
    onBattery || lowBattery || (chargePct !== null && chargePct <= 25)
      ? 'critical'
      : (loadPct !== null && loadPct >= 85) || (chargePct !== null && chargePct <= 50)
        ? 'warning'
        : 'ok';

  return {
    driver: isApc ? 'apcupsd' : 'nut',
    model: model || 'UPS Locale',
    status: statusRaw || 'OL',
    onBattery,
    lowBattery,
    chargePct: chargePct !== null ? Math.round(chargePct) : null,
    loadPct: loadPct !== null ? Math.round(loadPct) : null,
    runtimeMin,
    health,
  };
}

/** Nome del cluster PVE estratto da `/cluster/status`, se presente. */
function extractClusterName(api) {
  const status = api?.['/cluster/status']?.data;
  if (!Array.isArray(status)) return '';
  const cluster = status.find((x) => x && x.type === 'cluster' && typeof x.name === 'string');
  return cluster ? text(cluster.name, 60) : '';
}

/** Converte il testo inviato dall'agent nella struttura usata da ProxPulse. */
export function parseAgentReport(rawText) {
  const sections = splitSections(rawText);
  const meta = parseKeyValues(sections.get('meta'));
  const api = Object.create(null); // chiavi esterne: nessun prototipo da inquinare
  for (const [key, txt] of sections) {
    if (key.startsWith('api /')) api[key.slice(4)] = parseApiSection(txt);
  }
  const product = ['pve', 'pbs'].includes(meta.get('product')) ? meta.get('product') : null;
  return {
    node: (meta.get('hostname') || '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 63) || 'sconosciuto',
    agentVersion: Math.min(Math.trunc(Number(meta.get('agent_version'))) || 1, 9999),
    product,
    clusterName: product === 'pve' ? extractClusterName(api) : '',
    system: meta.get('pve') || meta.get('pbs') || '',
    // chiave con cui il nodo accetta aggiornamenti dal pannello ('' = solo aggiornamento manuale)
    updateKey: parsePublicKey(meta.get('update_key')) || '',
    updateError: UPDATE_ERRORS.includes(meta.get('update_error')) ? meta.get('update_error') : '',
    api: product ? api : null,
    smart: parseDiskSmart(sections.get('disk_smart')),
    ups: parseUps(sections.get('ups')),
    hw: parseHwRaid(sections),
  };
}
