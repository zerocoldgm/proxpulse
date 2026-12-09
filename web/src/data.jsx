import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

const Ctx = createContext(null);
const REFRESH_MS = 15000;

export function DataProvider({ children }) {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const timer = useRef();

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setOverview(await api.get('/overview'));
      setError(null);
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
    timer.current = setInterval(refresh, REFRESH_MS);
    const onVis = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer.current);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [refresh]);

  return <Ctx.Provider value={{ overview, error, loading, refresh }}>{children}</Ctx.Provider>;
}

export const useData = () => useContext(Ctx);
