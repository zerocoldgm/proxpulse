import { list, num, text } from '../../lib/clean.js';
import { parseApiSection } from './api.js';

/** Interpreta la sezione opzionale `disk_smart` (temperature e contatori SMART pre-guasto per disco). */
export function parseDiskSmart(txt) {
  if (!txt) return Object.create(null);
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
