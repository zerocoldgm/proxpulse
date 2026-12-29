import { parseKeyValues } from '../sections.js';
import { num, text } from '../../lib/clean.js';

const JUNK_DMI =
  /^(to be filled|default string|not specified|none|unknown|n\/a|system (product|manufacturer|serial)|0+|123456789)/i;
const cleanDmi = (v, max = 80) => {
  const s = text(v, max);
  return !s || JUNK_DMI.test(s) ? '' : s;
};

/** Interpreta la sezione opzionale `hw_passport` (marca, modello, Service Tag, BIOS da /sys/class/dmi/id). */
export function parseHwPassport(txt) {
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
export function parseNetStatus(txt) {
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
export function parseNtpStatus(txt) {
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
