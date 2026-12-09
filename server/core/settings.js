import path from 'node:path';
import { config } from '../config.js';
import { readJson, writeJsonAtomic } from '../lib/files.js';

/**
 * Impostazioni modificabili dal pannello (data/settings.json).
 * Non fanno parte del backup: riguardano solo questa installazione.
 */
const file = () => path.join(config.dataDir, 'settings.json');
let settings = null;

const load = () => (settings ??= readJson(file(), {}));

export const getSetting = (key) => load()[key] ?? null;

export function setSetting(key, value) {
  const next = { ...load() };
  if (value === null || value === undefined) delete next[key];
  else next[key] = value;
  writeJsonAtomic(file(), next);
  settings = next;
}

export function _resetForTests() {
  settings = null;
}
