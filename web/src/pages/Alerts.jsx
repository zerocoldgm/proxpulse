import { useState } from 'react';
import { BellRing, History, Hourglass } from 'lucide-react';
import { api } from '../api.js';
import { useData } from '../data.jsx';
import { Loading, useApi } from '../useApi.jsx';
import { Card, CardHeader, PageHeader, StatusBadge } from '../components/ui.jsx';
import { IssueList } from '../components/health.jsx';
import { dateTime, CATEGORY_LABEL } from '../format.js';

const KIND_LABEL = { open: 'Aperto', resolved: 'Risolto', reminder: 'Promemoria' };

export default function Alerts() {
  const { overview } = useData();
  const { data, error: loadError, reload } = useApi('/alerts', { refreshOn: overview });
  const [error, setError] = useState('');
  const ack = (issue) =>
    api
      .post('/alerts/ack', { key: issue.key, on: !issue.ackedAt })
      .then(() => setError(''))
      .catch((err) => setError(err.message))
      .finally(reload);

  if (!data) return <Loading error={loadError} />;
  return (
    <>
      <PageHeader
        icon={BellRing}
        iconTone="rose"
        title="Avvisi"
        subtitle="Problemi attivi e storico degli ultimi 500 eventi"
      />
      <Card className="mb-6">
        <CardHeader
          icon={BellRing}
          title="Problemi attivi"
          subtitle={`${data.active.length} attivi · “Preso in carico” ferma i promemoria finché il problema resta aperto`}
        />
        {error && (
          <p role="alert" className="px-5 pt-3 text-sm text-crit">
            {error}
          </p>
        )}
        {data.starting && !data.active.length ? (
          <div className="flex items-start gap-3 px-5 py-6 text-sm text-muted">
            <Hourglass className="mt-0.5 h-5 w-5 shrink-0 text-info" />
            <span>
              ProxPulse è appena partito: per qualche minuto aspetta che tutte le sedi abbiano inviato i dati
              prima di aprire avvisi e mandare notifiche. Lo stato attuale dei server è già nella Panoramica.
            </span>
          </div>
        ) : (
          <IssueList issues={data.active} onAck={ack} />
        )}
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
                  label={KIND_LABEL[e.kind] || e.kind}
                />
                <span className="text-xs text-muted">
                  {e.server} · {CATEGORY_LABEL[e.category] || e.category}
                  {e.muted && ' · in manutenzione, non notificato'}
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
