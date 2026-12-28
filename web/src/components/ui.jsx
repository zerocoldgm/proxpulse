import { createContext, useContext, useEffect, useId } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Wrench } from 'lucide-react';
import { STATUS_LABEL, until } from '../format.js';

/** @typedef {import('react').ReactNode} Node */
/** @typedef {import('react').ElementType} Icon  icona di lucide-react */

const TONE = {
  ok: { text: 'text-ok', bg: 'bg-ok', soft: 'bg-ok/10 text-ok border-ok/25' },
  warning: { text: 'text-warn', bg: 'bg-warn', soft: 'bg-warn/10 text-warn border-warn/25' },
  critical: { text: 'text-crit', bg: 'bg-crit', soft: 'bg-crit/10 text-crit border-crit/30' },
  offline: { text: 'text-crit', bg: 'bg-crit', soft: 'bg-crit/10 text-crit border-crit/30' },
  info: { text: 'text-info', bg: 'bg-info', soft: 'bg-info/10 text-info border-info/25' },
  pending: { text: 'text-muted', bg: 'bg-muted', soft: 'bg-surface-3 text-muted border-line' },
  disabled: { text: 'text-faint', bg: 'bg-faint', soft: 'bg-surface-3 text-muted border-line' },
};

/** Colori di uno stato; uno stato sconosciuto ha quelli neutri. */
export const tone = (/** @type {string} */ s) => TONE[/** @type {keyof typeof TONE} */ (s)] || TONE.pending;

const ICON_BADGE = {
  blue: 'from-[#3b82f6] to-[#1d4ed8] shadow-[0_8px_20px_-6px_rgb(37_99_235/0.55)]',
  orange: 'from-[#f97316] to-[#ea580c] shadow-[0_8px_20px_-6px_rgb(249_115_22/0.5)]',
  emerald: 'from-[#10b981] to-[#059669] shadow-[0_8px_20px_-6px_rgb(16_185_129/0.5)]',
  rose: 'from-[#f43f5e] to-[#e11d48] shadow-[0_8px_20px_-6px_rgb(244_63_94/0.5)]',
  violet: 'from-[#8b5cf6] to-[#6d28d9] shadow-[0_8px_20px_-6px_rgb(139_92_246/0.5)]',
  cyan: 'from-[#06b6d4] to-[#0284c7] shadow-[0_8px_20px_-6px_rgb(6_182_212/0.5)]',
};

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
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${t.soft} ${className}`}
    >
      <StatusDot status={status} size="h-1.5 w-1.5" pulse={false} />
      {label || STATUS_LABEL[status] || status}
    </span>
  );
}

/**
 * Mini anello percentuale circolare (stile AtlasPVE) per CPU, RAM, storage e usura SSD.
 * @param {{ value: number, size?: number, stroke?: number, warn?: number, crit?: number, showLabel?: boolean, invert?: boolean, glow?: boolean }} props
 */
export function RingGauge({
  value,
  size = 34,
  stroke = 3,
  warn = 85,
  crit = 95,
  showLabel = true,
  invert = false,
  glow = false,
}) {
  const v = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - v / 100);
  const strokeColor = invert
    ? v <= crit
      ? 'var(--color-crit)'
      : v <= warn
        ? 'var(--color-warn)'
        : 'var(--color-ok)'
    : v >= crit
      ? 'var(--color-crit)'
      : v >= warn
        ? 'var(--color-warn)'
        : 'var(--color-accent)';
  return (
    <span
      className="relative inline-grid shrink-0 place-items-center"
      style={{
        width: size,
        height: size,
        filter: glow ? `drop-shadow(0 0 8px ${strokeColor})` : undefined,
      }}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--color-surface-3)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          className="pp-ring-stroke"
        />
      </svg>
      {showLabel && (
        <span
          className={`absolute font-semibold tabular-nums leading-none text-fg ${
            size >= 52 ? 'text-xs' : 'text-[9px]'
          }`}
        >
          {Math.round(v)}%
        </span>
      )}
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
  const color =
    v >= crit ? 'bg-crit' : v >= warn ? 'bg-warn' : 'bg-gradient-to-r from-[#3b82f6] to-[#2563eb]';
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
  const className = `card group relative block overflow-hidden p-4 ${to ? 'transition hover:-translate-y-0.5 hover:border-line-strong' : ''}`;
  const body = (
    <>
      {t && status !== 'ok' && <div className={`absolute inset-x-0 top-0 h-0.5 ${t.bg}`} />}
      <div className="flex items-start justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{label}</span>
        {Icon && (
          <span
            className={`grid h-8 w-8 place-items-center rounded-xl border border-line bg-surface-2 ${t ? t.text : 'text-accent-text'}`}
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

/**
 * Riquadro KPI visuale con anello di salute circolare (RingGauge) o evidenziazione critica.
 * @param {{
 *   icon: Icon,
 *   label: string,
 *   value: Node,
 *   sub?: Node,
 *   ring?: number,
 *   ringInvert?: boolean,
 *   status?: string,
 *   to?: string,
 *   onClick?: () => void,
 * }} props
 */
export function VisualKpi({
  icon: Icon,
  label,
  value,
  sub,
  ring,
  ringInvert = false,
  status = 'ok',
  to,
  onClick,
}) {
  const t = tone(status);
  const bad = status === 'critical' || status === 'offline';
  const warn = status === 'warning';
  const interactive = Boolean(to || onClick);
  const content = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
            <Icon className={`h-3.5 w-3.5 shrink-0 ${t.text}`} />
            <span className="truncate">{label}</span>
          </div>
          <div
            className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${bad ? 'text-crit' : ''}`}
          >
            {value}
          </div>
        </div>
        {typeof ring === 'number' && (
          <RingGauge
            value={ring}
            size={44}
            stroke={3.5}
            invert={ringInvert}
            warn={ringInvert ? 99 : 85}
            crit={ringInvert ? 80 : 95}
          />
        )}
      </div>
      {sub && (
        <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
          <span className="truncate">{sub}</span>
          {interactive && (
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-faint transition group-hover:text-accent-text" />
          )}
        </div>
      )}
    </>
  );

  const cls = `card group flex w-full flex-col justify-between p-4 text-left transition ${
    bad
      ? 'border-crit/40 bg-gradient-to-br from-crit/12 via-surface to-surface hover:border-crit/70'
      : warn
        ? 'border-warn/35 hover:border-warn/60'
        : interactive
          ? 'hover:border-line-strong'
          : ''
  }`;

  if (to) {
    return (
      <Link to={to} className={cls}>
        {content}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cls}>
        {content}
      </button>
    );
  }
  return <div className={cls}>{content}</div>;
}

/**
 * Striscia telemetrica unificata in stile vetro scuro: sostituisce 4 box KPI ingombranti con
 * un'unica barra sottile e ariosa così la scena visuale rimane subito in primo piano.
 * @param {{
 *   items: {
 *     key?: string,
 *     icon: Icon,
 *     label: string,
 *     value: Node,
 *     sub?: Node,
 *     ring?: number,
 *     ringInvert?: boolean,
 *     status?: string,
 *     active?: boolean,
 *     to?: string,
 *     onClick?: () => void,
 *   }[],
 *   className?: string,
 *   ariaLabel?: string,
 * }} props
 */
export function MetricStrip({ items, className = '', ariaLabel = 'Indicatori principali' }) {
  return (
    <div
      role="region"
      aria-label={ariaLabel}
      className={`card grid grid-cols-2 divide-y divide-line/60 overflow-hidden sm:grid-cols-4 sm:divide-x sm:divide-y-0 ${className}`}
    >
      {items.map((item, idx) => {
        const Icon = item.icon;
        const st = item.status || 'ok';
        const t = tone(st);
        const isCrit = st === 'critical' || st === 'offline';
        const isWarn = st === 'warning';
        const interactive = Boolean(item.to || item.onClick);

        const inner = (
          <div className="flex min-w-0 items-center justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.11em] text-muted">
                <Icon className={`h-3.5 w-3.5 shrink-0 ${t.text}`} aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </div>
              <div
                className={`mt-1 truncate text-lg font-bold leading-tight tracking-tight tabular-nums ${
                  isCrit ? 'text-crit' : isWarn ? 'text-warn' : 'text-fg'
                }`}
              >
                {item.value}
              </div>
              {item.sub && <div className="mt-0.5 truncate text-[11px] text-muted">{item.sub}</div>}
            </div>
            {typeof item.ring === 'number' ? (
              <RingGauge
                value={item.ring}
                size={36}
                stroke={3.5}
                invert={item.ringInvert}
                warn={item.ringInvert ? 99 : 85}
                crit={item.ringInvert ? 80 : 95}
              />
            ) : (
              interactive && (
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-faint transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent-text" />
              )
            )}
          </div>
        );

        const baseCls = `group relative min-w-0 px-4 py-3 text-left transition ${
          item.active
            ? 'bg-accent/10'
            : isCrit
              ? 'bg-crit/[0.05] hover:bg-crit/[0.09]'
              : interactive
                ? 'hover:bg-surface-2/70'
                : ''
        }`;

        const accentBar =
          isCrit || isWarn || item.active ? (
            <span
              aria-hidden="true"
              className={`absolute inset-x-0 top-0 h-[2px] ${
                item.active ? 'bg-accent' : isCrit ? 'bg-crit' : 'bg-warn'
              }`}
            />
          ) : null;

        const key = item.key || `${item.label}-${idx}`;
        if (item.to) {
          return (
            <Link key={key} to={item.to} className={baseCls}>
              {accentBar}
              {inner}
            </Link>
          );
        }
        if (item.onClick) {
          return (
            <button key={key} type="button" onClick={item.onClick} className={baseCls}>
              {accentBar}
              {inner}
            </button>
          );
        }
        return (
          <div key={key} className={baseCls}>
            {accentBar}
            {inner}
          </div>
        );
      })}
    </div>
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
    <span className="rounded-md border border-pve/30 bg-pve/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-pve">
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

/**
 * Intestazione di pagina con icona squircle colorata (opzionale) e titolo.
 * @param {{ title: string, subtitle?: Node, right?: Node, icon?: Icon, iconTone?: keyof typeof ICON_BADGE }} props
 */
export function PageHeader({ title, subtitle, right, icon: Icon, iconTone = 'blue' }) {
  useTitle(title);
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        {Icon && (
          <span
            className={`grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-gradient-to-br text-white ${ICON_BADGE[iconTone] || ICON_BADGE.blue}`}
            aria-hidden="true"
          >
            <Icon className="h-5 w-5" />
          </span>
        )}
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-0.5 text-xs text-muted sm:text-sm">{subtitle}</p>}
        </div>
      </div>
      {right}
    </div>
  );
}

/**
 * Selettore vista stile pill (es. Lista | Mappa | Bay dischi).
 * @param {{ value: string, onChange: (v: string) => void, options: { id: string, label: string, icon?: Icon }[], label: string }} props
 */
export function ViewSwitch({ value, onChange, options, label }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface p-1"
    >
      {options.map(({ id, label: text, icon: Icon }) => {
        const active = value === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(id)}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              active
                ? 'bg-gradient-to-b from-[#2563eb] to-[#1d4ed8] text-white shadow-[0_4px_14px_-4px_rgb(37_99_235/0.7)]'
                : 'text-muted hover:bg-surface-2 hover:text-fg'
            }`}
          >
            {Icon && <Icon className="h-3.5 w-3.5" />}
            {text}
          </button>
        );
      })}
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
