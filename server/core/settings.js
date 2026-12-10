/**
 * Impostazioni modificabili dal pannello (settings.json): manutenzione, problemi di ProxPulse,
 * esito della copia esterna, nuovo indirizzo per gli agent.
 * Non fanno parte del backup: riguardano solo questa installazione.
 */
/** Nuovo indirizzo di ProxPulse da comunicare agli agent (pagina Backup, "Sposta gli agent"). */
export const AGENT_MOVE_KEY = 'agentMoveTo';

export function createSettings({ store }) {
  const doc = store.document({ file: 'settings.json', initial: () => ({}) });
  return {
    get: (key) => doc.get()[key] ?? null,
    set(key, value) {
      const next = { ...doc.get() };
      if (value === null || value === undefined) delete next[key];
      else next[key] = value;
      doc.set(next);
    },
  };
}
