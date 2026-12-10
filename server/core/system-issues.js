/**
 * Problemi di ProxPulse stesso (backup automatico non riuscito, copia esterna fallita):
 * compaiono tra gli avvisi e vengono notificati come quelli delle sedi.
 * Sono salvati su disco e ripresi a ogni ciclo di controllo (vedi poller.pollAll).
 */
const KEY = 'systemIssues';
export const SYSTEM = { id: 'proxpulse', name: 'ProxPulse' };

export function createSystemIssues({ settings, alerts }) {
  const getSystemIssues = () => Object.values(settings.get(KEY) || {});
  return {
    /** Imposta (o con `null` cancella) un problema identificato da `id`. */
    setSystemIssue(id, issue) {
      const all = { ...(settings.get(KEY) || {}) };
      if (issue) all[id] = { severity: 'warning', category: 'proxpulse', link: '/backup', ...issue, id };
      else delete all[id];
      settings.set(KEY, Object.keys(all).length ? all : null);
    },
    getSystemIssues,
    /** Confronta i problemi di ProxPulse con quelli noti e restituisce gli eventi da notificare. */
    trackSystemIssues: () => alerts.trackIssues(SYSTEM, getSystemIssues()),
  };
}
