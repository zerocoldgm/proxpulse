/**
 * Utilità condivise dai parser RAID hardware/software (limiti di sicurezza, pulizia righe,
 * estrazione temperatura e contatori disco).
 *
 * L'output arriva dall'esterno: ogni campo viene ripulito, le righe hanno una lunghezza massima
 * e le espressioni regolari sono lineari, così un report anomalo non rallenta il server.
 */
export const MAX_TEXT = 256 * 1024;
export const MAX_LINE = 1000;

/** Righe di una sezione di testo, entro i limiti e senza caratteri di controllo. */
export const lines = (txt) =>
  String(txt || '')
    .slice(0, MAX_TEXT)
    .split('\n')
    .map((l) => l.slice(0, MAX_LINE).replace(/\p{Cc}/gu, ' '));

/** "chiave: valore" di una riga (null se non lo è). Con `spaced` serve uno spazio prima dei due punti. */
export function keyValue(line, { spaced = false } = {}) {
  const i = line.indexOf(':');
  if (i < 1 || (spaced && !/\s/.test(line[i - 1]))) return null;
  const key = line.slice(0, i).trim();
  return key ? [key, line.slice(i + 1).trim()] : null;
}

/** Estrae la temperatura in °C da stringhe tipo "29C", "34 C (93 F)" o "41" (null se non valida). */
export function parseTempC(raw) {
  const m = String(raw || '').match(/(-?\d{1,3})\s*°?\s*C?\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= -10 && n <= 130 ? n : null;
}

export const worst = (...hs) =>
  hs.includes('critical')
    ? 'critical'
    : hs.includes('warning')
      ? 'warning'
      : hs.includes('unknown')
        ? 'unknown'
        : 'ok';

export function safeJson(txt) {
  if (!txt) return null;
  const i = txt.indexOf('{');
  if (i < 0) return null;
  try {
    return JSON.parse(txt.slice(i));
  } catch {
    return null;
  }
}

/** Stato noto di una tabella (etichetta, gravità); uno sconosciuto vale "attenzione". */
export const known = (table, state) =>
  Object.hasOwn(table, state) ? table[state] : [state || '?', 'warning'];

export function applyDriveCounters(d) {
  const notes = [];
  if (d.smartAlert) notes.push('allarme SMART');
  if (d.predictiveFailures > 0) notes.push(`${d.predictiveFailures} predictive failure`);
  if (d.mediaErrors > 0) notes.push(`${d.mediaErrors} errori media`);
  if (notes.length) {
    d.notes = notes.join(', ');
    if (d.health === 'ok') d.health = 'warning';
  }
}
