import { Link } from 'react-router-dom';
import { TrendingUp } from 'lucide-react';
import { Card, CardHeader, Bar } from '../../components/ui.jsx';
import { fullName } from '../../../../shared/servers.js';

/** Storage e pool che al ritmo attuale si riempiranno entro 30 giorni, da tutte le sedi. */
export function FillingUp({ servers }) {
  const items = servers
    .flatMap((s) => (s.forecasts || []).map((f) => ({ ...f, server: s })))
    .filter((f) => f.daysToFull <= 30)
    .sort((a, b) => a.daysToFull - b.daysToFull);
  if (!items.length) return null;
  return (
    <Card className="mb-6 overflow-hidden">
      <CardHeader
        icon={TrendingUp}
        title="Spazio in esaurimento"
        subtitle="Al ritmo degli ultimi 14 giorni, entro 30 giorni"
      />
      <ul className="grid lg:grid-cols-2">
        {items.slice(0, 8).map((f, i) => (
          <li
            key={f.server.id + f.key}
            className={`border-line/70 ${i ? 'border-t' : ''} ${i === 1 ? 'lg:border-t-0' : ''} lg:odd:border-r`}
          >
            <Link to={`/servers/${f.server.id}`} className="block px-5 py-3 hover:bg-surface-2/60">
              <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">
                  {f.label} <span className="text-xs text-muted">· {fullName(f.server)}</span>
                </span>
                <span className={`shrink-0 text-xs ${f.daysToFull <= 14 ? 'text-warn' : 'text-muted'}`}>
                  pieno tra ~{f.daysToFull} giorni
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
