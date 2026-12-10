import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorText } from './api.js';

/**
 * Carica una risorsa dell'API e la tiene aggiornata.
 *  - `refreshMs`: ricarica a intervalli (0 = solo all'apertura);
 *  - `refreshOn`: ricarica quando questo valore cambia (es. la panoramica appena aggiornata).
 * La risposta è legata al percorso: cambiando percorso non si mostra quella vecchia, nemmeno se arriva dopo.
 * Un errore dopo un caricamento riuscito lascia i dati precedenti e riempie `error`.
 * @param {string} path
 * @param {{ refreshMs?: number, refreshOn?: unknown }} [options]
 * @returns {{ data: any, error: string, reload: () => Promise<unknown> }}
 */
export function useApi(path, { refreshMs = 0, refreshOn } = {}) {
  const [state, setState] = useState(
    /** @type {{ path: string | null, data: any, error: string }} */ ({ path: null, data: null, error: '' }),
  );
  // percorso richiesto adesso: le risposte di un percorso precedente (o dopo la chiusura) si scartano
  const wanted = useRef(/** @type {string | null} */ (null));
  useEffect(() => {
    wanted.current = path;
    return () => {
      wanted.current = null;
    };
  }, [path]);

  const reload = useCallback(
    () =>
      api.get(path).then(
        (data) => wanted.current === path && setState({ path, data, error: '' }),
        (err) =>
          wanted.current === path &&
          setState((s) => ({ path, data: s.path === path ? s.data : null, error: errorText(err) })),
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

/**
 * Messaggio mostrato finché una pagina (o una scheda) non ha i suoi dati.
 * @param {{ error?: string, className?: string }} props
 */
export function Loading({ error, className = '' }) {
  return error ? (
    <p role="alert" className={`text-sm text-crit ${className}`}>
      {error}
    </p>
  ) : (
    <p className={`text-sm text-muted ${className}`}>Caricamento…</p>
  );
}
