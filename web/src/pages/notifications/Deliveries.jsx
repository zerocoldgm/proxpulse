import { dateTime } from '../../format.js';
import { StatusBadge } from '../../components/ui.jsx';
import { CHANNEL_LABEL } from './ChannelCard.jsx';

export function Deliveries({ items }) {
  if (!items.length) return <p className="px-5 py-6 text-sm text-muted">Nessun invio dall'ultimo avvio.</p>;
  return (
    <ul className="divide-y divide-line/70">
      {items.map((d, i) => (
        <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-sm">
          <span className="w-28 shrink-0 text-xs tabular-nums text-faint">{dateTime(d.at)}</span>
          <StatusBadge status={d.ok ? 'ok' : 'critical'} label={d.ok ? 'Inviato' : 'Non riuscito'} />
          <span className="w-20 text-xs text-muted">
            {CHANNEL_LABEL[d.channel]}
            {d.test ? ' (prova)' : ''}
          </span>
          <span className="min-w-0 flex-1 truncate">{d.subject}</span>
          {!d.ok && (
            <span className="w-full pl-32 text-xs text-crit">
              {d.error}
              {d.retryIn !== undefined && ` — nuovo tentativo tra ${Math.round(d.retryIn / 1000)} s`}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
