// @ts-check
import { isWorse } from '../../shared/severity.js';
import { evaluateHwRaid } from './rules/hwraid.js';
import { runHealthRules } from './rules/index.js';

export { HEALTH_RULES, runHealthRules } from './rules/index.js';

/**
 * Calcola problemi e stato complessivo di uno snapshot con le soglie effettive (`thresholds`).
 * Le regole sono orchestrate da `server/core/rules/` in moduli isolati per categoria.
 */
export function evaluate(snapshot, thresholds, options) {
  const issues = [];
  const add = (severity, category, message, extra = {}) =>
    issues.push({ severity, category, message, ...extra });

  if (snapshot.awaitingAgent) {
    add('info', 'agent', snapshot.error);
    return { status: 'pending', issues };
  }
  if (!snapshot.reachable) {
    const what = snapshot.mode === 'agent' ? 'Server offline' : 'Server non raggiungibile';
    add('offline', 'server', `${what}: ${snapshot.error}`, { id: 'offline' });
    // in modalità agent l'avviso "agent non risponde" è già compreso in "server offline"
    try {
      evaluateHwRaid(snapshot.hwraid, add, thresholds, { skipStale: snapshot.mode === 'agent' });
    } catch {
      /* lo stato offline del server resta comunque visibile */
    }
    return { status: 'offline', issues };
  }

  runHealthRules(snapshot, thresholds, add, options);

  const worst = issues.reduce((w, i) => (isWorse(i.severity, w) ? i.severity : w), 'ok');
  const status = worst === 'critical' || worst === 'warning' ? worst : 'ok';
  return { status, issues };
}
