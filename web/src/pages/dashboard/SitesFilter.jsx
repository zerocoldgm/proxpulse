import { useState } from 'react';

const FILTER_KEY = 'pp.dashboard.filter';

/**
 * Filtro della griglia dei server, ricordato nel browser.
 * @returns {[string, (value: string) => void]}
 */
export function useSitesFilter() {
  const [value, setValue] = useState(() =>
    localStorage.getItem(FILTER_KEY) === 'problems' ? 'problems' : 'all',
  );
  const set = (/** @type {string} */ v) => {
    localStorage.setItem(FILTER_KEY, v);
    setValue(v);
  };
  return [value, set];
}
