// @ts-check
/**
 * Ripulisce i valori che arrivano dall'esterno (report degli agent, API Proxmox, output dei tool RAID)
 * prima che entrino nei dati di ProxPulse: lì un campo ha sempre il tipo che ci si aspetta, quindi
 * un valore inatteso non può far fallire un controllo, una notifica o una pagina del pannello.
 */

/** Testo su una riga: stringa o numero, senza caratteri di controllo, lunga al massimo `max`. */
export function text(value, max = 300) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value)
    .replace(/\p{Cc}/gu, ' ')
    .trim()
    .slice(0, max);
}

/** Numero finito (anche scritto come testo), altrimenti null. */
export function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Elenco di oggetti (al massimo `max`): scarta tutto ciò che non lo è. */
export function list(value, max = Infinity) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const x of value) {
    if (x !== null && typeof x === 'object') {
      out.push(x);
      if (out.length >= max) break;
    }
  }
  return out;
}

/** Oggetto semplice, altrimenti un oggetto vuoto. */
export function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
