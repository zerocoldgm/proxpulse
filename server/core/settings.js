/**
 * Impostazioni modificabili dal pannello (settings.json): manutenzione, problemi di ProxPulse,
 * esito della copia esterna, nuovo indirizzo per gli agent.
 * Non fanno parte del backup: riguardano solo questa installazione.
 */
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
