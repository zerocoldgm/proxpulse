import { useState } from 'react';
import { FileKey2, ShieldCheck, ShieldAlert, Clock, CheckCircle2, Lock } from 'lucide-react';
import { useData } from '../data.jsx';
import { api, errorText } from '../api.js';
import { Loading } from '../useApi.jsx';
import {
  Card,
  CardHeader,
  Empty,
  PageHeader,
  Panel,
  Segmented,
  VisualKpi,
  useTitle,
} from '../components/ui.jsx';
import { CertRow } from './server/TlsCertCard.jsx';
import { certDaysLeft, certStatus } from '../../../shared/health.js';
import { fullName } from '../../../shared/servers.js';

export default function Certs() {
  useTitle('Certificati TLS');
  const { overview, error, refresh } = useData();
  const [filter, setFilter] = useState('all');
  const [busyId, setBusyId] = useState(/** @type {string | null} */ (null));
  const [refreshError, setRefreshError] = useState('');

  if (!overview) return <Loading error={error} />;
  const { servers, thresholds } = overview;
  const warnDays = thresholds?.certWarnDays ?? 30;
  const critDays = thresholds?.certCritDays ?? 7;

  // Raccoglie tutti i certificati di tutti i server e li ordina dal più urgente (scadenza più vicina)
  const items = servers
    .flatMap((s) =>
      (s.certs || []).map((cert) => ({
        key: `${s.id}|${cert.node}|${cert.filename}`,
        server: s,
        cert,
        status: certStatus(cert, thresholds),
        days: certDaysLeft(cert) ?? 99999,
      })),
    )
    .sort((a, b) => a.days - b.days);

  const expiring = items.filter((x) => x.status === 'warning' || x.status === 'critical');
  const critical = items.filter((x) => x.status === 'critical');
  const warning = items.filter((x) => x.status === 'warning');
  const valid = items.filter((x) => x.status === 'ok');

  const shown = filter === 'expiring' ? expiring : filter === 'ok' ? valid : items;

  const validPct = items.length ? Math.round((valid.length / items.length) * 100) : 100;

  const refreshServer = async (serverId) => {
    setBusyId(serverId);
    setRefreshError('');
    try {
      await api.post(`/servers/${serverId}/refresh`);
      await refresh();
    } catch (err) {
      setRefreshError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={FileKey2}
        iconTone={critical.length ? 'orange' : 'blue'}
        title="Certificati TLS"
        subtitle={`Controllo automatico su tutti i nodi Proxmox VE e PBS · avviso a ${warnDays} giorni, critico a ${critDays} giorni`}
      />

      {/* 4 KPI visuali immediati */}
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <VisualKpi
          icon={FileKey2}
          label="Certificati rilevati"
          value={`${items.length}`}
          sub={`su ${servers.length} server monitorati`}
          ring={items.length ? validPct : undefined}
          ringInvert
          status={critical.length ? 'critical' : warning.length ? 'warning' : 'ok'}
        />
        <VisualKpi
          icon={ShieldCheck}
          label="Validi (> 30g)"
          value={`${valid.length}`}
          sub="Nessuna azione richiesta"
          status="ok"
          onClick={() => setFilter('ok')}
        />
        <VisualKpi
          icon={Clock}
          label={`In scadenza (≤ ${warnDays}g)`}
          value={`${warning.length}`}
          sub={warning.length ? 'Rinnovo consigliato a breve' : 'Nessuno in scadenza'}
          status={warning.length ? 'warning' : 'ok'}
          onClick={() => setFilter('expiring')}
        />
        <VisualKpi
          icon={ShieldAlert}
          label={`Urgenti (≤ ${critDays}g)`}
          value={`${critical.length}`}
          sub={critical.length ? 'Da rinnovare subito' : 'Nessun certificato critico'}
          status={critical.length ? 'critical' : 'ok'}
          onClick={() => setFilter('expiring')}
        />
      </div>

      {/* Chiarimento immediato: VPS ProxPulse automatico vs nodi Proxmox */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-ok/30 bg-ok/[0.05] px-4 py-3 text-xs text-fg">
        <Lock className="h-4 w-4 shrink-0 text-ok" />
        <span>
          <strong>Dashboard ProxPulse (VPS):</strong> il certificato HTTPS del pannello si rinnova da solo con
          Caddy, non devi fare mai nulla. Qui sotto trovi invece tutti i certificati dei tuoi nodi Proxmox VE
          e PBS con la guida passo-passo pronta da copiare.
        </span>
      </div>

      {refreshError && (
        <p role="alert" className="rounded-xl border border-crit/30 bg-crit/10 px-4 py-3 text-sm text-crit">
          Verifica non riuscita: {refreshError}
        </p>
      )}

      {items.length ? (
        <Card>
          <CardHeader
            icon={expiring.length ? ShieldAlert : CheckCircle2}
            title="Tutti i certificati dei nodi"
            subtitle="Ordinati dal più vicino alla scadenza · per quelli in scadenza la guida 1-2-3 è già aperta"
            right={
              <Segmented
                label="Filtra certificati"
                value={filter}
                onChange={setFilter}
                options={[
                  ['all', `Tutti (${items.length})`],
                  ['expiring', `Da rinnovare (${expiring.length})`],
                  ['ok', `Validi (${valid.length})`],
                ]}
              />
            }
          />
          <div className="space-y-3 p-5">
            {shown.length ? (
              shown.map(({ key, server, cert }) => (
                <CertRow
                  key={key}
                  cert={cert}
                  serverType={server.type}
                  serverMode={server.mode}
                  thresholds={thresholds}
                  serverLabel={fullName(server)}
                  serverLink={`/servers/${server.id}`}
                  onRefresh={() => refreshServer(server.id)}
                  refreshing={busyId === server.id}
                />
              ))
            ) : (
              <p className="py-4 text-center text-sm text-muted">Nessun certificato in questa categoria.</p>
            )}
          </div>
        </Card>
      ) : (
        <Panel>
          <Empty icon={FileKey2} title="Nessun certificato ancora rilevato">
            I certificati TLS dei nodi compaiono automaticamente appena i server Proxmox inviano il primo
            report con l'Agent v13 (o tramite connessione API).
          </Empty>
        </Panel>
      )}
    </div>
  );
}
