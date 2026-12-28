import { useState } from 'react';
import { BellRing, History, Hourglass } from 'lucide-react';
import { api } from '../api.js';
import { useData } from '../data.jsx';
import { Loading, useApi } from '../useApi.jsx';
import { Card, CardHeader, PageHeader } from '../components/ui.jsx';
import { IssueList } from '../components/health.jsx';
import { EventTimeline } from '../components/EventTimeline.jsx';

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
        subtitle="Problemi attivi e cronologia visiva di incidenti, cambi disco e manutenzioni"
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
        <CardHeader
          icon={History}
          title="Cronologia eventi"
          subtitle="Problemi, risoluzioni, dischi sostituiti rilevati automaticamente e finestre di manutenzione"
        />
        <EventTimeline events={data.history} filterable />
      </Card>
    </>
  );
}
