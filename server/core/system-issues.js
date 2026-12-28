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
    /** Imposta (o con `null` cancella) un problema identificato da `id` evitando scritture inutili su disco. */
    setSystemIssue(id, issue) {
      const cur = settings.get(KEY) || {};
      if (!issue) {
        if (!(id in cur)) return;
        const all = { ...cur };
        delete all[id];
        settings.set(KEY, Object.keys(all).length ? all : null);
        return;
      }
      const next = { severity: 'warning', category: 'proxpulse', link: '/backup', ...issue, id };
      if (id in cur && JSON.stringify(cur[id]) === JSON.stringify(next)) return;
      settings.set(KEY, { ...cur, [id]: next });
    },
    getSystemIssues,
    /** Confronta i problemi di ProxPulse con quelli noti e restituisce gli eventi da notificare. */
    trackSystemIssues: () => alerts.trackIssues(SYSTEM, getSystemIssues()),
  };
}
