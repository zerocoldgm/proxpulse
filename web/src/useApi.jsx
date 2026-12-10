import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';

/**
 * Carica una risorsa dell'API e la tiene aggiornata.
 *  - `refreshMs`: ricarica a intervalli (0 = solo all'apertura);
 *  - `refreshOn`: ricarica quando questo valore cambia (es. la panoramica appena aggiornata).
 * La risposta è legata al percorso: cambiando percorso non si mostra quella vecchia.
 * Un errore dopo un caricamento riuscito lascia i dati precedenti e riempie `error`.
 */
export function useApi(path, { refreshMs = 0, refreshOn } = {}) {
  const [state, setState] = useState({ path: null, data: null, error: '' });
  const reload = useCallback(
    () =>
      api.get(path).then(
        (data) => setState({ path, data, error: '' }),
        (err) => setState((s) => ({ path, data: s.path === path ? s.data : null, error: err.message })),
      ),
    [path],
  );
  useEffect(() => {
    reload();
    if (!refreshMs) return undefined;
    const timer = setInterval(reload, refreshMs);
    return () => clearInterval(timer);
  }, [reload, refreshMs, refreshOn]);
  const current = state.path === path;
  return { data: current ? state.data : null, error: current ? state.error : '', reload };
}

/** Messaggio mostrato finché una pagina non ha i suoi dati. */
export function Loading({ error }) {
  return error ? (
    <p className="text-sm text-crit">{error}</p>
  ) : (
    <p className="text-sm text-muted">Caricamento…</p>
  );
}
