import { useEffect, useRef, useState } from 'react';
import { Wrench } from 'lucide-react';
import { api, errorText } from '../../api.js';

const DURATIONS = [
  [30, '30 minuti'],
  [60, '1 ora'],
  [120, '2 ore'],
  [240, '4 ore'],
  [480, '8 ore'],
  [1440, '24 ore'],
];

/** Pulsante "Manutenzione": silenzia le notifiche del server per il tempo scelto. */
export function MaintenanceButton({ serverId, active, onChange }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const box = useRef(/** @type {HTMLDivElement | null} */ (null));

  // il menu si chiude con Esc o cliccando fuori
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    const onDown = (e) => !box.current?.contains(e.target) && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  const call = async (fn) => {
    setError('');
    try {
      await fn();
      setOpen(false);
      onChange();
    } catch (err) {
      setError(errorText(err));
    }
  };
  if (active)
    return (
      <div>
        <button
          className="btn-ghost px-2.5 py-1.5 text-xs"
          onClick={() => call(() => api.del(`/servers/${serverId}/maintenance`))}
          title="Riattiva subito le notifiche"
        >
          <Wrench className="h-3.5 w-3.5" /> Termina manutenzione
        </button>
        {error && (
          <p role="alert" className="mt-1 text-xs text-crit">
            {error}
          </p>
        )}
      </div>
    );
  return (
    <div className="relative" ref={box}>
      <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Wrench className="h-3.5 w-3.5" /> Manutenzione
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-2 w-64 rounded-xl border border-line bg-surface p-2 shadow-xl">
          <p className="px-2 pb-2 pt-1 text-xs text-muted">
            Silenzia le notifiche di questo server. I problemi ancora presenti alla fine ti verranno
            notificati.
          </p>
          {DURATIONS.map(([minutes, label]) => (
            <button
              key={minutes}
              className="block w-full rounded-lg px-3 py-1.5 text-left text-sm hover:bg-surface-2"
              onClick={() => call(() => api.post(`/servers/${serverId}/maintenance`, { minutes }))}
            >
              {label}
            </button>
          ))}
          {error && (
            <p role="alert" className="px-2 pt-1 text-xs text-crit">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
