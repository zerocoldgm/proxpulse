import { splitSections, parseKeyValues } from './sections.js';
import { parseHwRaid } from './hwraid.js';
import { list, num, text } from '../lib/clean.js';
import { parsePublicKey } from '../security/sshsig.js';

/** Versione dell'agent distribuita da questo ProxPulse: se un nodo ne usa una precedente, suggeriamo l'aggiornamento. */
export const AGENT_VERSION = 16;
/** Prima versione che sa aggiornarsi da sola sul nodo, con `proxpulse-agent update`. */
export const SELF_UPDATE_SINCE = 6;
/** @param {number} version versione dell'agent che ha inviato un report */
export const isOutdated = (version) => version < AGENT_VERSION;

/** Motivi per cui un nodo può rifiutare o annullare un aggiornamento proposto dal pannello. */
const UPDATE_ERRORS = ['download', 'signature', 'version', 'autorollback'];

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

const JUNK_DMI =
  /^(to be filled|default string|not specified|none|unknown|n\/a|system (product|manufacturer|serial)|0+|123456789)/i;
const cleanDmi = (v, max = 80) => {
  const s = text(v, max);
  return !s || JUNK_DMI.test(s) ? '' : s;
};

/** Interpreta la sezione opzionale `hw_passport` (marca, modello, Service Tag, BIOS da /sys/class/dmi/id). */
function parseHwPassport(txt) {
  if (!txt || !txt.trim()) return null;
  const kv = parseKeyValues(txt);
  const vendor = cleanDmi(kv.get('vendor'), 80);
  const model = cleanDmi(kv.get('model'), 80);
  const serial = cleanDmi(kv.get('serial'), 64);
  const bios = cleanDmi(kv.get('bios'), 64);
  if (!vendor && !model && !serial && !bios) return null;
  return { vendor, model, serial, bios };
}

/** Interpreta la sezione opzionale `net_status` (NIC fisiche con link/velocità e Bond/LACP). */
function parseNetStatus(txt) {
  if (!txt || !txt.trim()) return { nics: [], bonds: [] };
  const nics = [];
  const bonds = [];
  for (const raw of txt.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split('|');
    if (parts[0] === 'nic' && parts[1] && nics.length < 32) {
      const name = text(parts[1], 32);
      const state = text(parts[2], 16).toLowerCase() || 'unknown';
      const speedMbps = num(parts[3]);
      nics.push({
        name,
        state,
        speedMbps: speedMbps !== null && speedMbps > 0 ? Math.trunc(speedMbps) : null,
      });
    } else if (parts[0] === 'bond' && parts[1] && bonds.length < 16) {
      const name = text(parts[1], 32);
      const mode = text(parts[2], 64);
      const [upRaw, totRaw] = String(parts[3] || '0/0').split('/');
      const up = Math.max(0, Math.trunc(Number(upRaw) || 0));
      const total = Math.max(0, Math.trunc(Number(totRaw) || 0));
      const downSlaves = String(parts[4] || '')
        .split(',')
        .map((s) => text(s, 32))
        .filter(Boolean);
      if (total > 0) bonds.push({ name, mode, up, total, downSlaves });
    }
  }
  return { nics, bonds };
}

/** Interpreta la sezione opzionale `ntp_status` (sincronizzazione orologio chrony/timesyncd). */
function parseNtpStatus(txt) {
  if (!txt || !txt.trim()) return null;
  const kv = parseKeyValues(txt);
  const syncedVal = kv.get('synced');
  if (syncedVal !== 'yes' && syncedVal !== 'no') return null;
  const offsetSec = num(kv.get('offset_sec'));
  return {
    source: text(kv.get('source'), 20) || 'ntp',
    synced: syncedVal === 'yes',
    offsetMs: offsetSec !== null ? Math.round(Math.abs(offsetSec) * 1000) : null,
  };
}

/** Interpreta la sezione opzionale `lvm_thin` (pool thin local-lvm: spazio dati e metadata%). */
function parseLvmThin(txt) {
  if (!txt || !txt.trim()) return [];
  const out = [];
  for (const raw of txt.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split('|');
    if (parts[0] !== 'thin' || !parts[1] || !parts[2] || out.length >= 24) continue;
    const vg = text(parts[1], 64);
    const lv = text(parts[2], 64);
    const size = num(parts[3]);
    const dataPct = num(parts[4]);
    const metaPct = num(parts[5]);
    if (!vg || !lv) continue;
    out.push({
      vg,
      lv,
      size: size !== null && size > 0 ? Math.trunc(size) : 0,
      dataPct: dataPct !== null && dataPct >= 0 && dataPct <= 100 ? Number(dataPct.toFixed(1)) : null,
      metaPct: metaPct !== null && metaPct >= 0 && metaPct <= 100 ? Number(metaPct.toFixed(1)) : null,
    });
  }
  return out;
}

/** Interpreta il contatore OOM-Killer Linux (`oom_kill=<N>` da /proc/vmstat). */
function parseOomKills(txt) {
  if (!txt || !txt.trim()) return null;
  const kv = parseKeyValues(txt);
  const v = num(kv.get('oom_kill'));
  return v !== null && v >= 0 ? Math.trunc(v) : null;
}

/** Interpreta lo stato dei servizi core Proxmox (`svc|<nome>|<stato>`). */
function parseCoreServices(txt) {
  if (!txt || !txt.trim()) return [];
  const out = [];
  const VALID = new Set(['active', 'inactive', 'failed', 'activating', 'deactivating']);
  for (const raw of txt.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split('|');
    if (parts[0] !== 'svc' || !parts[1] || !parts[2] || out.length >= 16) continue;
    const name = text(parts[1], 48);
    const state = text(parts[2], 24).toLowerCase();
    if (name && VALID.has(state)) out.push({ name, state });
  }
  return out;
}

/** Interpreta la telemetria dell'agent stesso (`run_ms`, `load1`, `load_shed`, `isolated`). */
function parseAgentPerf(txt) {
  if (!txt || !txt.trim()) return null;
  const kv = parseKeyValues(txt);
  const runMs = num(kv.get('run_ms'));
  const load1 = num(kv.get('load1'));
  return {
    runMs: runMs !== null && runMs >= 0 && runMs <= 600000 ? Math.trunc(runMs) : null,
    load1: load1 !== null && load1 >= 0 ? Number(load1.toFixed(2)) : null,
    loadShed: kv.get('load_shed') === '1',
    isolated: kv.get('isolated') === '1',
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
    kernel: text(meta.get('kernel'), 64),
    kernelLatest: text(meta.get('kernel_latest'), 64),
    rebootRequired: meta.get('reboot_required') === '1',
    // chiave con cui il nodo accetta aggiornamenti dal pannello ('' = solo aggiornamento manuale)
    updateKey: parsePublicKey(meta.get('update_key')) || '',
    updateError: UPDATE_ERRORS.includes(meta.get('update_error')) ? meta.get('update_error') : '',
    api: product ? api : null,
    smart: parseDiskSmart(sections.get('disk_smart')),
    ups: parseUps(sections.get('ups')),
    passport: parseHwPassport(sections.get('hw_passport')),
    network: parseNetStatus(sections.get('net_status')),
    ntp: parseNtpStatus(sections.get('ntp_status')),
    lvmThin: parseLvmThin(sections.get('lvm_thin')),
    oomKills: parseOomKills(sections.get('oom_status')),
    services: parseCoreServices(sections.get('core_services')),
    agentPerf: parseAgentPerf(sections.get('agent_perf')),
    hw: parseHwRaid(sections),
  };
}
