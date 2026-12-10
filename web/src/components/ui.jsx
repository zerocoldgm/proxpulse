import { createContext, useContext, useEffect, useId } from 'react';
import { Link } from 'react-router-dom';
import { Wrench } from 'lucide-react';
import { STATUS_LABEL, until } from '../format.js';

/** @typedef {import('react').ReactNode} Node */
/** @typedef {import('react').ElementType} Icon  icona di lucide-react */

const TONE = {
  ok: { text: 'text-ok', bg: 'bg-ok', soft: 'bg-ok/10 text-ok border-ok/25' },
  warning: { text: 'text-warn', bg: 'bg-warn', soft: 'bg-warn/10 text-warn border-warn/25' },
  critical: { text: 'text-crit', bg: 'bg-crit', soft: 'bg-crit/10 text-crit border-crit/30' },
  offline: { text: 'text-off', bg: 'bg-off', soft: 'bg-off/15 text-muted border-off/30' },
  info: { text: 'text-info', bg: 'bg-info', soft: 'bg-info/10 text-info border-info/25' },
  pending: { text: 'text-muted', bg: 'bg-muted', soft: 'bg-surface-3 text-muted border-line' },
  disabled: { text: 'text-faint', bg: 'bg-faint', soft: 'bg-surface-3 text-muted border-line' },
};

/** Colori di uno stato; uno stato sconosciuto ha quelli neutri. */
export const tone = (/** @type {string} */ s) => TONE[/** @type {keyof typeof TONE} */ (s)] || TONE.pending;

/**
 * Pallino colorato dello stato. Da solo il colore non basta: dove accanto non c'è già un testo
 * con lo stato, `label` lo dice a chi usa un lettore di schermo (e nel suggerimento al passaggio).
 * @param {{ status: string, size?: string, pulse?: boolean, label?: string }} props
 */
export function StatusDot({ status, size = 'h-2.5 w-2.5', pulse, label }) {
  const t = tone(status);
  const animate = pulse ?? (status === 'critical' || status === 'offline');
  return (
    <span
      className={`relative inline-flex shrink-0 ${size} rounded-full ${t.bg} ${t.text} ${animate ? 'pulse-ring' : ''}`}
      title={label}
    >
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}

/** @param {{ status: string, label?: string, className?: string }} props */
export function StatusBadge({ status, label, className = '' }) {
  const t = tone(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${t.soft} ${className}`}
    >
      <StatusDot status={status} size="h-1.5 w-1.5" pulse={false} />
      {label || STATUS_LABEL[status] || status}
    </span>
  );
}

/**
 * Riquadro semplice, senza titolo.
 * @param {{ className?: string, children: Node }} props
 */
export function Panel({ className = '', children }) {
  return <div className={`card ${className}`}>{children}</div>;
}

/** Id del titolo della scheda: la scheda è una sezione con quel nome (lettori di schermo, test). */
const CardTitle = createContext(/** @type {string | undefined} */ (undefined));

/**
 * Scheda con titolo: va sempre usata con un `CardHeader` dentro.
 * @param {{ className?: string, children: Node }} props
 */
export function Card({ className = '', children }) {
  const titleId = useId();
  return (
    <CardTitle.Provider value={titleId}>
      <section className={`card ${className}`} aria-labelledby={titleId}>
        {children}
      </section>
    </CardTitle.Provider>
  );
}

/** @param {{ icon?: Icon, title: Node, subtitle?: Node, right?: Node }} props */
export function CardHeader({ icon: Icon, title, subtitle, right }) {
  const titleId = useContext(CardTitle);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
      <div className="flex min-w-0 items-center gap-2.5">
        {Icon && <Icon className="h-4 w-4 shrink-0 text-muted" />}
        <div className="min-w-0">
          <h2 id={titleId} className="truncate text-sm font-semibold">
            {title}
          </h2>
          {subtitle && <p className="truncate text-xs text-muted">{subtitle}</p>}
        </div>
      </div>
      {right}
    </div>
  );
}

/**
 * Contenitore di una tabella larga: scorre in orizzontale, anche da tastiera.
 * @param {{ label: string, className?: string, children: Node }} props
 */
export function ScrollX({ label, className = '', children }) {
  return (
    // relative: gli elementi fuori flusso (es. testi per lettori di schermo) restano dentro l'area che scorre
    <div role="group" aria-label={label} tabIndex={0} className={`relative overflow-x-auto ${className}`}>
      {children}
    </div>
  );
}

/** @param {{ value: number, warn?: number, crit?: number, className?: string }} props */
export function Bar({ value, warn = 85, crit = 95, className = '' }) {
  const v = Math.max(0, Math.min(100, value || 0));
  const color = v >= crit ? 'bg-crit' : v >= warn ? 'bg-warn' : 'bg-gradient-to-r from-accent to-accent-2';
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full bg-surface-3 ${className}`}>
      <div
        className={`h-full rounded-full ${color} transition-[width] duration-700`}
        style={{ width: `${v}%` }}
      />
    </div>
  );
}

/**
 * Numero in evidenza; con `to` l'intero riquadro è un collegamento.
 * @param {{ icon?: Icon, label: string, value: Node, sub?: Node, status?: string, to?: string }} props
 */
export function Stat({ icon: Icon, label, value, sub, status, to }) {
  const t = status ? tone(status) : null;
  const className = `card group relative block overflow-hidden p-4 ${to ? 'transition hover:border-line-strong' : ''}`;
  const body = (
    <>
      {t && status !== 'ok' && <div className={`absolute inset-x-0 top-0 h-0.5 ${t.bg}`} />}
      <div className="flex items-start justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-muted">{label}</span>
        {Icon && (
          <span
            className={`grid h-8 w-8 place-items-center rounded-lg border border-line bg-surface-2 ${t ? t.text : 'text-muted'}`}
          >
            <Icon className="h-4 w-4" />
          </span>
        )}
      </div>
      <div className="mt-2 text-2xl font-semibold tabular-nums tracking-tight">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </>
  );
  return to ? (
    <Link to={to} className={className}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** @param {{ icon?: Icon, title: string, children?: Node }} props */
export function Empty({ icon: Icon, title, children }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {Icon && (
        <span className="mb-4 grid h-12 w-12 place-items-center rounded-2xl border border-line bg-surface-2 text-muted">
          <Icon className="h-5 w-5" />
        </span>
      )}
      <p className="text-sm font-semibold">{title}</p>
      {children && <div className="mt-1 max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}

/** @param {{ type: string }} props */
export function TypeBadge({ type }) {
  return type === 'pbs' ? (
    <span className="rounded-md border border-info/30 bg-info/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-info">
      PBS
    </span>
  ) : (
    <span className="rounded-md border border-accent/30 bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-accent">
      PVE
    </span>
  );
}

/** Titolo della scheda del browser: il nome della pagina aperta. */
export function useTitle(/** @type {string | undefined} */ title) {
  useEffect(() => {
    document.title = title ? `${title} · ProxPulse` : 'ProxPulse';
  }, [title]);
}

/** @param {{ title: string, subtitle?: Node, right?: Node }} props */
export function PageHeader({ title, subtitle, right }) {
  useTitle(title);
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}

/**
 * Sede in manutenzione: notifiche silenziate fino a `untilIso`.
 * @param {{ untilIso?: string | null }} props
 */
export function MaintenanceBadge({ untilIso }) {
  if (!untilIso) return null;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border border-info/30 bg-info/10 px-2.5 py-0.5 text-xs font-medium text-info"
      title="Notifiche silenziate"
    >
      <Wrench className="h-3 w-3" /> Manutenzione fino alle {until(untilIso)}
    </span>
  );
}

/** @param {{ checked: boolean, onChange: (checked: boolean) => void, label: Node }} props */
export function Toggle({ checked, onChange, label }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="h-4 w-4 accent-[var(--color-accent)]"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}

/** @param {{ label: Node, hint?: Node, children: Node }} props */
export function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-faint">{hint}</span>}
    </label>
  );
}

/**
 * Gruppo di pulsanti a scelta singola (filtri, intervalli). `options`: [[valore, etichetta]].
 * @param {{ value: string, onChange: (value: string) => void, options: [string, Node][], label: string, className?: string }} props
 */
export function Segmented({ value, onChange, options, label, className = '' }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`flex rounded-lg border border-line bg-surface p-0.5 ${className}`}
    >
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          onClick={() => onChange(id)}
          aria-pressed={value === id}
          className={`rounded-md px-2.5 py-1 text-xs transition ${
            value === id ? 'bg-surface-3 font-medium text-fg' : 'text-muted hover:text-fg'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
