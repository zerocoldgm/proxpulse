import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, errorText } from './api.js';

/** @typedef {{ overview: any, error: string, loading: boolean, live: boolean, refresh: () => Promise<void> }} Data */

const Ctx = createContext(/** @type {Data | null} */ (null));
const FALLBACK_MS = 15000;
const LIVE_SYNC_MS = 45000;
const DEBOUNCE_MS = 350;

/**
 * Panoramica di tutte le sedi: si aggiorna in tempo reale via SSE (/api/events) appena arriva
 * un report da un agent o cambia stato, con fallback automatico a polling se il canale si chiude.
 * Se un aggiornamento fallisce restano i dati precedenti e `error` dice perché.
 * @param {{ children: import('react').ReactNode }} props
 */
export function DataProvider({ children }) {
  const [overview, setOverview] = useState(/** @type {any} */ (null));
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [live, setLive] = useState(false);
  const debounce = useRef(/** @type {ReturnType<typeof setTimeout> | null} */ (null));
  const liveRef = useRef(false);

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
    // sincronizzazione con il server: primo caricamento, canale live SSE e rete di sicurezza periodica
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();

    const scheduleRefresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (debounce.current) clearTimeout(debounce.current);
      debounce.current = setTimeout(() => {
        debounce.current = null;
        refresh();
      }, DEBOUNCE_MS);
    };

    /** @type {EventSource | null} */
    let es = null;
    if (typeof EventSource !== 'undefined') {
      es = new EventSource('/api/events');
      es.addEventListener('ready', () => {
        liveRef.current = true;
        setLive(true);
      });
      es.addEventListener('update', scheduleRefresh);
      es.onerror = () => {
        liveRef.current = false;
        setLive(false);
      };
    }

    let lastSync = Date.now();
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const gap = liveRef.current ? LIVE_SYNC_MS : FALLBACK_MS;
      if (Date.now() - lastSync >= gap - 500) {
        lastSync = Date.now();
        refresh();
      }
    }, FALLBACK_MS);

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        lastSync = Date.now();
        refresh();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      es?.close();
      if (debounce.current) clearTimeout(debounce.current);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  return <Ctx.Provider value={{ overview, error, loading, live, refresh }}>{children}</Ctx.Provider>;
}

/** Panoramica e stato del suo aggiornamento: solo dentro `DataProvider`. */
export function useData() {
  const data = useContext(Ctx);
  if (!data) throw new Error('useData va usato dentro DataProvider');
  return data;
}
