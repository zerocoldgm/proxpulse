import { splitSections, parseKeyValues } from './sections.js';
import { parseHwRaid } from './hwraid.js';

/** Versione dell'agent distribuita da questo ProxPulse: se un nodo ne usa una precedente, suggeriamo l'aggiornamento. */
export const AGENT_VERSION = 3;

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
  if (/^\s*(null)?\s*$/.test(txt)) return { data: null };
  return {
    error:
      txt
        .split('\n')
        .find((l) => l.trim())
        ?.trim()
        .slice(0, 300) || 'errore sconosciuto',
  };
}

/** Converte il testo inviato dall'agent nella struttura usata da ProxPulse. */
export function parseAgentReport(text) {
  const sections = splitSections(text);
  const meta = parseKeyValues(sections.get('meta'));
  const api = Object.create(null); // chiavi esterne: nessun prototipo da inquinare
  for (const [key, txt] of sections) {
    if (key.startsWith('api /')) api[key.slice(4)] = parseApiSection(txt);
  }
  const product = ['pve', 'pbs'].includes(meta.get('product')) ? meta.get('product') : null;
  return {
    node: (meta.get('hostname') || 'sconosciuto').slice(0, 100),
    agentVersion: Number(meta.get('agent_version')) || 1,
    product,
    system: meta.get('pve') || meta.get('pbs') || '',
    api: product ? api : null,
    hw: parseHwRaid(sections),
  };
}
