import { splitSections, parseKeyValues } from './sections.js';
import { parseHwRaid } from './hwraid.js';
import { text } from '../lib/clean.js';
import { parsePublicKey } from '../security/sshsig.js';

/** Versione dell'agent distribuita da questo ProxPulse: se un nodo ne usa una precedente, suggeriamo l'aggiornamento. */
export const AGENT_VERSION = 7;
/** Prima versione che sa aggiornarsi da sola sul nodo, con `proxpulse-agent update`. */
export const SELF_UPDATE_SINCE = 6;
/** @param {number} version versione dell'agent che ha inviato un report */
export const isOutdated = (version) => version < AGENT_VERSION;

/** Motivi per cui un nodo può rifiutare un aggiornamento proposto dal pannello. */
const UPDATE_ERRORS = ['download', 'signature', 'version'];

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
  const trimmed = txt.trim();
  if (trimmed === '' || trimmed === 'null') return { data: null };
  return { error: text(trimmed.split('\n')[0]) || 'errore sconosciuto' };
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
    node: (meta.get('hostname') || '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 63) || 'sconosciuto',
    agentVersion: Math.min(Math.trunc(Number(meta.get('agent_version'))) || 1, 9999),
    product,
    system: meta.get('pve') || meta.get('pbs') || '',
    // chiave con cui il nodo accetta aggiornamenti dal pannello ('' = solo aggiornamento manuale)
    updateKey: parsePublicKey(meta.get('update_key')) || '',
    updateError: UPDATE_ERRORS.includes(meta.get('update_error')) ? meta.get('update_error') : '',
    api: product ? api : null,
    hw: parseHwRaid(sections),
  };
}
