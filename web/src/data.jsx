import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, errorText } from './api.js';

/** @typedef {{ overview: any, error: string, loading: boolean, refresh: () => Promise<void> }} Data */

const Ctx = createContext(/** @type {Data | null} */ (null));
const REFRESH_MS = 15000;

/**
 * Panoramica di tutte le sedi, ricaricata a intervalli finché la scheda del browser è visibile.
 * Se un aggiornamento fallisce restano i dati precedenti e `error` dice perché.
 * @param {{ children: import('react').ReactNode }} props
 */
export function DataProvider({ children }) {
  const [overview, setOverview] = useState(/** @type {any} */ (null));
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setOverview(await api.get('/overview'));
      setError('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // sincronizzazione con il server: primo caricamento e poi a intervalli
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
    const timer = setInterval(() => document.visibilityState === 'visible' && refresh(), REFRESH_MS);
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  return <Ctx.Provider value={{ overview, error, loading, refresh }}>{children}</Ctx.Provider>;
}

/** Panoramica e stato del suo aggiornamento: solo dentro `DataProvider`. */
export function useData() {
  const data = useContext(Ctx);
  if (!data) throw new Error('useData va usato dentro DataProvider');
  return data;
}
