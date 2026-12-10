import { useState } from 'react';

const FILTER_KEY = 'pp.dashboard.filter';

/** Filtro della griglia dei server, ricordato nel browser. */
export function useSitesFilter() {
  const [value, setValue] = useState(() =>
    localStorage.getItem(FILTER_KEY) === 'problems' ? 'problems' : 'all',
  );
  const set = (v) => {
    localStorage.setItem(FILTER_KEY, v);
    setValue(v);
  };
  return [value, set];
}
