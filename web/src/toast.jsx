import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

const EVENT_NAME = 'pp:toast';

/**
 * Mostra una notifica toast elegante in basso a destra da qualsiasi punto dell'app.
 * @param {string} text
 * @param {'ok' | 'info' | 'warn' | 'crit'} [tone]
 */
export function notifyToast(text, tone = 'ok') {
  if (typeof window === 'undefined' || !text) return;
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { text, tone } }));
}

const TONE_CFG = {
  ok: { bar: 'bg-ok', icon: CheckCircle2, iconCls: 'text-ok' },
  info: { bar: 'bg-accent', icon: Info, iconCls: 'text-accent-text' },
  warn: { bar: 'bg-warn', icon: AlertTriangle, iconCls: 'text-warn' },
  crit: { bar: 'bg-crit', icon: AlertTriangle, iconCls: 'text-crit' },
};

/** Contenitore globale dei toast animati in stile Obsidian Glass. */
export function ToastViewport() {
  const [items, setItems] = useState(
    /** @type {{ id: number, text: string, tone: 'ok' | 'info' | 'warn' | 'crit' }[]} */ ([]),
  );

  useEffect(() => {
    let seq = 1;
    const onToast = (e) => {
      const detail = e.detail || {};
      const id = seq++;
      const tone = TONE_CFG[detail.tone] ? detail.tone : 'ok';
      setItems((prev) => [...prev.slice(-3), { id, text: String(detail.text || ''), tone }]);
      setTimeout(() => {
        setItems((prev) => prev.filter((x) => x.id !== id));
      }, 3200);
    };
    window.addEventListener(EVENT_NAME, onToast);
    return () => window.removeEventListener(EVENT_NAME, onToast);
  }, []);

  if (!items.length) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed bottom-4 right-4 z-[70] flex max-w-sm flex-col gap-2"
    >
      {items.map((item) => {
        const cfg = TONE_CFG[item.tone] || TONE_CFG.ok;
        const Icon = cfg.icon;
        return (
          <div
            key={item.id}
            role="status"
            className="pp-toast-in pointer-events-auto relative flex items-center gap-2.5 overflow-hidden rounded-xl border border-line-strong/80 bg-surface/95 py-2.5 pl-4 pr-3 text-xs font-medium text-fg shadow-[0_14px_34px_-12px_rgb(0_0_0/0.8)] backdrop-blur-xl"
          >
            <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${cfg.bar}`} />
            <Icon className={`h-4 w-4 shrink-0 ${cfg.iconCls}`} aria-hidden="true" />
            <span className="min-w-0 flex-1 leading-snug">{item.text}</span>
            <button
              type="button"
              onClick={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}
              aria-label="Chiudi notifica"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-muted transition hover:bg-surface-2 hover:text-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
