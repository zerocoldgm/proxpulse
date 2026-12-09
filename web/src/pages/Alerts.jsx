import { useEffect, useState } from 'react';
import { BellRing, History } from 'lucide-react';
import { api } from '../api.js';
import { useData } from '../data.jsx';
import { Card, CardHeader, PageHeader, StatusBadge } from '../components/ui.jsx';
import { IssueList } from '../components/health.jsx';
import { dateTime, CATEGORY_LABEL } from '../format.js';

export default function Alerts() {
  const { overview } = useData();
  const [data, setData] = useState(null);
  useEffect(() => {
    api
      .get('/alerts')
      .then(setData)
      .catch(() => {});
  }, [overview]);

  if (!data) return <p className="text-sm text-muted">Caricamento…</p>;
  return (
    <>
      <PageHeader title="Avvisi" subtitle="Problemi attivi e storico degli eventi dall'avvio del servizio" />
      <Card className="mb-6">
        <CardHeader icon={BellRing} title="Problemi attivi" subtitle={`${data.active.length} attivi`} />
        <IssueList issues={data.active} />
      </Card>
      <Card>
        <CardHeader icon={History} title="Storico eventi" subtitle="Apertura e risoluzione dei problemi" />
        {data.history.length ? (
          <ul className="divide-y divide-line/70">
            {data.history.map((e, i) => (
              <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-sm">
                <span className="w-28 shrink-0 text-xs tabular-nums text-faint">{dateTime(e.at)}</span>
                <StatusBadge
                  status={e.kind === 'resolved' ? 'ok' : e.severity}
                  label={e.kind === 'resolved' ? 'Risolto' : 'Aperto'}
                />
                <span className="text-xs text-muted">
                  {e.server} · {CATEGORY_LABEL[e.category] || e.category}
                </span>
                <span className="min-w-0 flex-1 truncate">{e.message}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 py-6 text-sm text-muted">Nessun cambiamento di stato registrato finora.</p>
        )}
      </Card>
    </>
  );
}
