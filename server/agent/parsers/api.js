import { text } from '../../lib/clean.js';

/** Interpreta l'output JSON di pvesh / proxmox-backup-debug; gli errori restano come messaggio. */
export function parseApiSection(txt) {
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

/** Nome del cluster PVE estratto da `/cluster/status`, se presente. */
export function extractClusterName(api) {
  const status = api?.['/cluster/status']?.data;
  if (!Array.isArray(status)) return '';
  const cluster = status.find((x) => x && x.type === 'cluster' && typeof x.name === 'string');
  return cluster ? text(cluster.name, 60) : '';
}
