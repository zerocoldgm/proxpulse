import { splitSections, parseKeyValues } from './sections.js';
import { parseHwRaid } from './hwraid.js';
import { extractClusterName, parseApiSection } from './parsers/api.js';
import { runSectionParsers } from './parsers/index.js';
import { text } from '../lib/clean.js';
import { log } from '../lib/log.js';
import { parsePublicKey } from '../security/sshsig.js';

export { SECTION_PARSERS, runSectionParsers } from './parsers/index.js';

/** Versione dell'agent distribuita da questo ProxPulse: se un nodo ne usa una precedente, suggeriamo l'aggiornamento. */
export const AGENT_VERSION = 16;
/** Prima versione che sa aggiornarsi da sola sul nodo, con `proxpulse-agent update`. */
export const SELF_UPDATE_SINCE = 6;
/** @param {number} version versione dell'agent che ha inviato un report */
export const isOutdated = (version) => version < AGENT_VERSION;

/** Motivi per cui un nodo può rifiutare o annullare un aggiornamento proposto dal pannello. */
const UPDATE_ERRORS = ['download', 'signature', 'version', 'autorollback'];

function safeParseHwRaid(sections) {
  try {
    return parseHwRaid(sections);
  } catch (err) {
    log.warn('[agent-parser:hwraid] errore durante il parsing:', err?.message || String(err));
    return {
      controllers: [],
      arrays: [],
      drives: [],
      missingTools: [],
      errors: [`Errore parsing RAID: ${err?.message || 'dati non validi'}`],
    };
  }
}

/** Converte il testo inviato dall'agent nella struttura usata da ProxPulse. */
export function parseAgentReport(rawText) {
  const sections = splitSections(rawText);
  const meta = parseKeyValues(sections.get('meta'));
  const api = Object.create(null); // chiavi esterne: nessun prototipo da inquinare
  for (const [key, txt] of sections) {
    if (key.startsWith('api /')) api[key.slice(4)] = parseApiSection(txt);
  }
  const product = ['pve', 'pbs'].includes(meta.get('product')) ? meta.get('product') : null;
  const parsedSections = runSectionParsers(sections);
  return {
    node: (meta.get('hostname') || '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 63) || 'sconosciuto',
    agentVersion: Math.min(Math.trunc(Number(meta.get('agent_version'))) || 1, 9999),
    product,
    clusterName: product === 'pve' ? extractClusterName(api) : '',
    system: meta.get('pve') || meta.get('pbs') || '',
    kernel: text(meta.get('kernel'), 64),
    kernelLatest: text(meta.get('kernel_latest'), 64),
    rebootRequired: meta.get('reboot_required') === '1',
    // chiave con cui il nodo accetta aggiornamenti dal pannello ('' = solo aggiornamento manuale)
    updateKey: parsePublicKey(meta.get('update_key')) || '',
    updateError: UPDATE_ERRORS.includes(meta.get('update_error')) ? meta.get('update_error') : '',
    api: product ? api : null,
    ...parsedSections,
    hw: safeParseHwRaid(sections),
  };
}
