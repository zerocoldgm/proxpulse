import { log } from '../../lib/log.js';
import { parseDiskSmart } from './smart.js';
import { parseUps } from './ups.js';
import { parseHwPassport, parseNetStatus, parseNtpStatus } from './hardware.js';
import { parseAgentPerf, parseCoreServices, parseLvmThin, parseOomKills } from './system.js';

/**
 * Registro dichiarativo dei parser delle sezioni opzionali inviate dall'agent.
 * Ogni parser gira isolato in un try/catch: un payload anomalo su una nuova telemetria
 * non compromette mai il parsing delle altre sezioni (es. RAID o SMART).
 */
export const SECTION_PARSERS = [
  { field: 'smart', section: 'disk_smart', fallback: () => Object.create(null), parse: parseDiskSmart },
  { field: 'ups', section: 'ups', fallback: () => null, parse: parseUps },
  { field: 'passport', section: 'hw_passport', fallback: () => null, parse: parseHwPassport },
  {
    field: 'network',
    section: 'net_status',
    fallback: () => ({ nics: [], bonds: [] }),
    parse: parseNetStatus,
  },
  { field: 'ntp', section: 'ntp_status', fallback: () => null, parse: parseNtpStatus },
  { field: 'lvmThin', section: 'lvm_thin', fallback: () => [], parse: parseLvmThin },
  { field: 'oomKills', section: 'oom_status', fallback: () => null, parse: parseOomKills },
  { field: 'services', section: 'core_services', fallback: () => [], parse: parseCoreServices },
  { field: 'agentPerf', section: 'agent_perf', fallback: () => null, parse: parseAgentPerf },
];

/** Esegue tutti i parser del registro (o una lista custom nei test) in modo isolato. */
export function runSectionParsers(sections, { parsers = SECTION_PARSERS } = {}) {
  const out = {};
  for (const p of parsers) {
    try {
      out[p.field] = p.parse(sections.get(p.section));
    } catch (err) {
      log.warn(`[agent-parser:${p.section}] errore durante il parsing:`, err?.message || String(err));
      out[p.field] = p.fallback();
    }
  }
  return out;
}
