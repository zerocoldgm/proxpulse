// @ts-check
import { log } from '../../lib/log.js';
import { evaluateNodes } from './nodes.js';
import { evaluateCerts } from './certs.js';
import { evaluateNetwork } from './network.js';
import { evaluateDisks } from './disks.js';
import { evaluateRaid } from './raid.js';
import { evaluateStorage } from './storage.js';
import { evaluateBackupsRule } from './backups.js';
import { evaluateHwRaidAndAgents } from './hwraid.js';

/**
 * Registro modulare delle regole di salute.
 * Ogni regola gira in un perimetro isolato (try/catch): un'anomalia imprevista in un modulo
 * (es. campo malformato da un vecchio Proxmox) non interrompe mai i controlli di dischi e RAID.
 */
export const HEALTH_RULES = [
  { id: 'nodes', run: evaluateNodes },
  { id: 'certs', run: evaluateCerts },
  { id: 'network', run: evaluateNetwork },
  { id: 'disks', run: evaluateDisks },
  { id: 'raid', run: evaluateRaid },
  { id: 'storage', run: evaluateStorage },
  { id: 'backups', run: evaluateBackupsRule },
  { id: 'hwraid', run: evaluateHwRaidAndAgents },
];

/**
 * Esegue tutte le regole del registro (o una lista custom nei test) con isolamento errori.
 * @param {any} snapshot
 * @param {any} thresholds
 * @param {(severity: string, category: string, message: string, extra?: Record<string, any>) => void} add
 * @param {{ rules?: Array<{ id: string, run: Function }> }} [options]
 */
export function runHealthRules(snapshot, thresholds, add, { rules = HEALTH_RULES } = {}) {
  for (const rule of rules) {
    try {
      rule.run(snapshot, thresholds, add);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log.error(`[health:${rule.id}] errore imprevisto:`, msg);
      add('info', 'collector', `Controllo "${rule.id}" saltato per errore interno: ${msg}`, {
        id: `rule-error|${rule.id}`,
      });
    }
  }
}
