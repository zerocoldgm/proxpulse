import { text } from '../../lib/clean.js';

/** Interpreta la sezione opzionale `ups` (NUT `upsc` o `apcaccess status`, 100% sola lettura). */
export function parseUps(txt) {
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
