// @ts-check
/**
 * Ciclo di vita dei server: cosa va ripulito quando un server sparisce (eliminato dal pannello
 * o assente dal backup ripristinato), in un solo punto. Chi aggiunge dati legati a un server
 * li cancella qui, e non serve ricordarsi di tutti i punti in cui un server può sparire.
 */
export function createLifecycle({
  servers,
  poller,
  maintenance,
  metrics,
  reports,
  diskRadar,
  sla,
  agentUpdates,
}) {
  /** Tutti i dati legati a un server: stato e avvisi, manutenzione, storico, SLA, report e richieste agent. */
  function forgetServerData(/** @type {string} */ id) {
    poller.forget(id);
    maintenance.endMaintenance(id);
    metrics.forgetMetrics(id);
    reports.forgetServerReports(id);
    diskRadar?.forgetServer(id);
    sla?.forget(id);
    agentUpdates?.forget?.(id);
  }

  return {
    forgetServerData,

    /** Elimina un server e i suoi dati. False se non esiste. */
    removeServer(/** @type {string} */ id) {
      if (!servers.deleteServer(id)) return false;
      forgetServerData(id);
      return true;
    },

    /**
     * Dopo un ripristino: i server rimasti ripartono da un controllo nuovo (stessi id e token,
     * quindi stessi agent e stesso storico); quelli non più presenti vengono ripuliti del tutto.
     * @param {string[]} beforeIds
     * @param {string[]} afterIds
     */
    afterServersReplaced(beforeIds, afterIds) {
      const keep = new Set(afterIds);
      for (const id of beforeIds) {
        if (keep.has(id)) poller.forget(id);
        else forgetServerData(id);
      }
    },
  };
}
