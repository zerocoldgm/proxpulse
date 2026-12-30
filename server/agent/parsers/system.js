import { parseKeyValues } from '../sections.js';
import { num, text } from '../../lib/clean.js';

/** Interpreta la sezione opzionale `lvm_thin` (pool thin local-lvm: spazio dati e metadata%). */
export function parseLvmThin(txt) {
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
export function parseOomKills(txt) {
  if (!txt || !txt.trim()) return null;
  const kv = parseKeyValues(txt);
  const v = num(kv.get('oom_kill'));
  return v !== null && v >= 0 ? Math.trunc(v) : null;
}

/** Interpreta lo stato dei servizi core Proxmox (`svc|<nome>|<stato>`). */
export function parseCoreServices(txt) {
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

/** Interpreta la telemetria dell'agent stesso (`run_ms`, `load1`, `load_shed`, `budget_cut`, `isolated`). */
export function parseAgentPerf(txt) {
  if (!txt || !txt.trim()) return null;
  const kv = parseKeyValues(txt);
  const runMs = num(kv.get('run_ms'));
  const load1 = num(kv.get('load1'));
  return {
    runMs: runMs !== null && runMs >= 0 && runMs <= 600000 ? Math.trunc(runMs) : null,
    load1: load1 !== null && load1 >= 0 ? Number(load1.toFixed(2)) : null,
    loadShed: kv.get('load_shed') === '1',
    budgetCut: kv.get('budget_cut') === '1',
    isolated: kv.get('isolated') === '1',
  };
}
