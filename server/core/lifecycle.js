// @ts-check
import { deleteServer } from './servers.js';
import { forget } from './poller.js';
import { endMaintenance } from './maintenance.js';
import { forgetMetrics } from './metrics.js';
import { forgetServerReports } from '../agent/reports.js';

/**
 * Ciclo di vita dei server: cosa va ripulito quando un server sparisce (eliminato dal pannello
 * o assente dal backup ripristinato), in un solo punto. Chi aggiunge dati legati a un server
 * li cancella qui, e non serve ricordarsi di tutti i punti in cui un server può sparire.
 */

/** Tutti i dati legati a un server: stato e avvisi, manutenzione, storico, report degli agent. */
export function forgetServerData(id) {
  forget(id);
  endMaintenance(id);
  forgetMetrics(id);
  forgetServerReports(id);
}

/** Elimina un server e i suoi dati. False se non esiste. */
export function removeServer(id) {
  if (!deleteServer(id)) return false;
  forgetServerData(id);
  return true;
}

/**
 * Dopo un ripristino: i server rimasti ripartono da un controllo nuovo (stessi id e token,
 * quindi stessi agent e stesso storico); quelli non più presenti vengono ripuliti del tutto.
 */
export function afterServersReplaced(beforeIds, afterIds) {
  const keep = new Set(afterIds);
  for (const id of beforeIds) {
    if (keep.has(id)) forget(id);
    else forgetServerData(id);
  }
}
