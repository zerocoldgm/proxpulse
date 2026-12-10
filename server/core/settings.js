import { defineDocument } from '../lib/store.js';

/**
 * Impostazioni modificabili dal pannello (data/settings.json).
 * Non fanno parte del backup: riguardano solo questa installazione.
 */
const doc = defineDocument({ file: 'settings.json', initial: () => ({}) });

export const getSetting = (key) => doc.get()[key] ?? null;

export function setSetting(key, value) {
  const next = { ...doc.get() };
  if (value === null || value === undefined) delete next[key];
  else next[key] = value;
  doc.set(next);
}
