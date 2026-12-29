import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorText } from './api.js';

/**
 * Carica una risorsa dell'API e la tiene aggiornata.
 *  - `refreshMs`: ricarica a intervalli (0 = solo all'apertura);
 *  - `refreshOn`: ricarica quando questo valore cambia (es. la panoramica appena aggiornata).
 * La risposta è legata al percorso: cambiando percorso non si mostra quella vecchia, nemmeno se arriva dopo.
 * Un errore dopo un caricamento riuscito lascia i dati precedenti e riempie `error`.
 * @param {string | null} path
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

  const reload = useCallback(() => {
    if (!path) return Promise.resolve();
    return api.get(path).then(
      (data) => wanted.current === path && setState({ path, data, error: '' }),
      (err) =>
        wanted.current === path &&
        setState((s) => ({ path, data: s.path === path ? s.data : null, error: errorText(err) })),
    );
  }, [path]);
  useEffect(() => {
    if (!path) return undefined;
    reload();
    if (!refreshMs) return undefined;
    const timer = setInterval(reload, refreshMs);
    return () => clearInterval(timer);
  }, [path, reload, refreshMs, refreshOn]);
  const current = state.path === path;
  return { data: current ? state.data : null, error: current ? state.error : '', reload };
}

/**
 * Skeleton animato commerciale mostrato finché una pagina (o una scheda) non ha i suoi dati.
 * @param {{ error?: string, className?: string }} props
 */
export function Loading({ error, className = '' }) {
  if (error) {
    return (
      <p
        role="alert"
        className={`rounded-xl border border-crit/35 bg-crit/10 px-4 py-3 text-sm text-crit ${className}`}
      >
        {error}
      </p>
    );
  }
  return (
    <div role="status" aria-label="Caricamento in corso" className={`space-y-4 ${className}`}>
      <span className="sr-only">Caricamento…</span>
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="pp-skeleton h-10 w-10 rounded-2xl" />
          <div className="space-y-2">
            <div className="pp-skeleton h-5 w-40 rounded-lg" />
            <div className="pp-skeleton h-3 w-56 rounded-md" />
          </div>
        </div>
        <div className="pp-skeleton hidden h-9 w-44 rounded-xl sm:block" />
      </div>
      <div className="card grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
        <div className="pp-skeleton h-12 rounded-xl" />
        <div className="pp-skeleton h-12 rounded-xl" />
        <div className="pp-skeleton h-12 rounded-xl" />
        <div className="pp-skeleton h-12 rounded-xl" />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <div className="pp-skeleton h-48 rounded-2xl" />
        <div className="pp-skeleton h-48 rounded-2xl" />
        <div className="pp-skeleton h-48 rounded-2xl" />
      </div>
    </div>
  );
}
