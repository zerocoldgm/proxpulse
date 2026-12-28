import { createContext, useCallback, useContext, useLayoutEffect, useState } from 'react';

const STORAGE_KEY = 'pp_theme';

/** @typedef {'dark' | 'light'} Theme */
/** @typedef {{ theme: Theme, toggle: () => void, setTheme: (t: Theme) => void }} ThemeCtx */

const Ctx = createContext(/** @type {ThemeCtx | null} */ (null));

/** @returns {Theme} */
function readInitialTheme() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* storage non disponibile */
  }
  return 'dark';
}

function applyTheme(/** @type {Theme} */ theme) {
  const root = document.documentElement;
  root.classList.add('theme-switching');
  root.classList.toggle('light', theme === 'light');
  root.classList.toggle('dark', theme === 'dark');
  // forza il ricalcolo sincrono degli stili così il cambio tema non lascia fotogrammi intermedi
  void root.offsetHeight;
  root.classList.remove('theme-switching');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#f4f7fb' : '#080b11');
}

/**
 * Gestione tema Scuro (predefinito) e Chiaro con salvataggio in localStorage.
 * @param {{ children: import('react').ReactNode }} props
 */
export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(readInitialTheme);

  useLayoutEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  const setTheme = useCallback((/** @type {Theme} */ next) => setThemeState(next), []);
  const toggle = useCallback(() => setThemeState((t) => (t === 'dark' ? 'light' : 'dark')), []);

  return <Ctx.Provider value={{ theme, toggle, setTheme }}>{children}</Ctx.Provider>;
}

/** @returns {ThemeCtx} */
export function useTheme() {
  const ctx = useContext(Ctx);
  if (!ctx) return { theme: 'dark', toggle: () => {}, setTheme: () => {} };
  return ctx;
}
