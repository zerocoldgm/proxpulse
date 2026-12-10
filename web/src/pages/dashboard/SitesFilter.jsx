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

export function FilterTabs({ value, onChange, total, problems }) {
  const tab = (id, label) => (
    <button
      type="button"
      onClick={() => onChange(id)}
      aria-pressed={value === id}
      className={`rounded-md px-2.5 py-1 text-xs transition ${
        value === id ? 'bg-surface-3 font-medium text-fg' : 'text-muted hover:text-fg'
      }`}
    >
      {label}
    </button>
  );
  return (
    <div className="flex rounded-lg border border-line bg-surface p-0.5">
      {tab('all', `Tutti (${total})`)}
      {tab('problems', `Con problemi (${problems})`)}
    </div>
  );
}
