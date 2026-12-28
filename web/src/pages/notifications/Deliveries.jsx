import { useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { dateTime } from '../../format.js';
import { Segmented, StatusBadge } from '../../components/ui.jsx';
import { CHANNEL_LABEL } from './ChannelCard.jsx';

export function Deliveries({ items }) {
  const [filter, setFilter] = useState('all');

  if (!items.length) {
    return (
      <p className="px-5 py-8 text-center text-sm text-muted">
        Nessun invio registrato dall'ultimo avvio. Usa <strong>“Invia notifica di prova”</strong> su un canale
        per verificarne subito il funzionamento.
      </p>
    );
  }

  const okCount = items.filter((d) => d.ok).length;
  const errCount = items.length - okCount;
  const shown =
    filter === 'ok' ? items.filter((d) => d.ok) : filter === 'err' ? items.filter((d) => !d.ok) : items;

  return (
    <div>
      {items.length > 1 && (
        <div className="border-b border-line bg-surface-2/40 px-5 py-2.5">
          <Segmented
            label="Filtra consegne notifiche"
            className="flex-wrap"
            value={filter}
            onChange={setFilter}
            options={[
              ['all', `Tutti (${items.length})`],
              ['ok', `Inviati (${okCount})`],
              ['err', `Errori (${errCount})`],
            ]}
          />
        </div>
      )}
      <ul className="divide-y divide-line/70">
        {shown.map((d, i) => (
          <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-5 py-3 text-sm">
            {d.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-ok" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0 text-crit" />
            )}
            <span className="w-28 shrink-0 font-mono text-xs tabular-nums text-faint">{dateTime(d.at)}</span>
            <StatusBadge status={d.ok ? 'ok' : 'critical'} label={d.ok ? 'Inviato' : 'Errore'} />
            <span className="rounded-md bg-surface-3 px-2 py-0.5 text-xs font-medium text-muted">
              {CHANNEL_LABEL[d.channel]}
              {d.test ? ' · prova' : ''}
            </span>
            <span className="min-w-0 flex-1 truncate text-fg">{d.subject}</span>
            {!d.ok && (
              <span className="w-full pl-8 text-xs text-crit">
                {d.error}
                {d.retryIn !== undefined &&
                  ` — nuovo tentativo automatico tra ${Math.round(d.retryIn / 1000)} s`}
              </span>
            )}
          </li>
        ))}
        {!shown.length && (
          <li className="px-5 py-6 text-center text-sm text-muted">Nessun invio in questa categoria.</li>
        )}
      </ul>
    </div>
  );
}
