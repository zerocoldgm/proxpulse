import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from './api.js';

const Ctx = createContext(null);
const REFRESH_MS = 15000;

/**
 * Panoramica di tutte le sedi, ricaricata a intervalli finché la scheda del browser è visibile.
 * Se un aggiornamento fallisce restano i dati precedenti e `error` dice perché.
 */
export function DataProvider({ children }) {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setOverview(await api.get('/overview'));
      setError('');
    } catch (e) {
      setError(e.message);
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

export const useData = () => useContext(Ctx);
