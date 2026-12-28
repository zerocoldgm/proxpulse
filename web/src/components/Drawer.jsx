import { useId } from 'react';
import { X } from 'lucide-react';
import { useDialog } from './useDialog.js';

/**
 * Pannello laterale a tutta altezza (finestra di dialogo): titolo, contenuto che scorre e piede con i pulsanti.
 * Con `onSubmit` il pannello è un form. Si chiude con la X, con Esc o cliccando fuori.
 * @param {object} props
 * @param {import('react').ReactNode} props.title
 * @param {import('react').ReactNode} [props.subtitle]
 * @param {boolean} [props.wide]
 * @param {() => void} props.onClose
 * @param {(e: import('react').FormEvent) => void} [props.onSubmit]
 * @param {import('react').ReactNode} [props.footer]
 * @param {import('react').ReactNode} props.children
 */
export function Drawer({ title, subtitle, wide = false, onClose, onSubmit, footer, children }) {
  const titleId = useId();
  const ref = useDialog(onClose);
  const Tag = onSubmit ? 'form' : 'div';
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="pp-backdrop-in absolute inset-0 bg-black/65 backdrop-blur-sm" onClick={onClose} />
      <Tag
        ref={ref}
        onSubmit={onSubmit}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`pp-drawer-in relative flex h-full w-full flex-col border-l border-line/80 bg-surface/95 shadow-2xl backdrop-blur-xl outline-none ${wide ? 'max-w-2xl' : 'max-w-lg'}`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-6 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate font-semibold">
              {title}
            </h2>
            {subtitle && <p className="truncate text-xs text-muted">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="btn-ghost px-2" aria-label="Chiudi">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">{children}</div>
        <div className="flex items-center justify-between gap-2 border-t border-line px-6 py-4">{footer}</div>
      </Tag>
    </div>
  );
}
