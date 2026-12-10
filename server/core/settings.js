/**
 * Impostazioni modificabili dal pannello (settings.json): manutenzione, problemi di ProxPulse,
 * esito della copia esterna, nuovo indirizzo per gli agent, chiave e firma per aggiornare gli agent.
 * Riguardano solo questa installazione e non fanno parte del backup, tranne chiave e firma degli agent
 * (i nodi accettano solo quella chiave: su un altro server deve restare la stessa).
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
