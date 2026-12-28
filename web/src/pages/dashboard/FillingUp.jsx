import { Link } from 'react-router-dom';
import { TrendingUp } from 'lucide-react';
import { Card, CardHeader, Bar } from '../../components/ui.jsx';
import { fullName } from '../../../../shared/servers.js';

/** Estrae storage e pool che al ritmo attuale si riempiranno entro 30 giorni. */
export function fillingUpItems(servers) {
  return (servers || [])
    .flatMap((s) => (s.forecasts || []).map((f) => ({ ...f, server: s })))
    .filter((f) => f.daysToFull <= 30)
    .sort((a, b) => a.daysToFull - b.daysToFull);
}

/** Scheda compatta degli storage in riempimento (entro 30 giorni). */
export function FillingUp({ servers }) {
  const items = fillingUpItems(servers);
  if (!items.length) return null;
  return (
    <Card className="overflow-hidden">
      <CardHeader
        icon={TrendingUp}
        title="Spazio in esaurimento"
        subtitle="Proiezione ultimi 14 giorni (< 30g)"
      />
      <ul className="divide-y divide-line/70">
        {items.slice(0, 6).map((f) => (
          <li key={f.server.id + f.key}>
            <Link to={`/servers/${f.server.id}`} className="block px-4 py-3 transition hover:bg-surface-2/60">
              <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="truncate font-semibold text-fg">{f.label}</div>
                  <div className="truncate text-[11px] text-muted">{fullName(f.server)}</div>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                    f.daysToFull <= 14
                      ? 'border-warn/45 bg-warn/10 text-warn'
                      : 'border-line bg-surface-2 text-muted'
                  }`}
                >
                  ~{f.daysToFull}g
                </span>
              </div>
              <Bar value={f.pct} />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
