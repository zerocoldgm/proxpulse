import { useState } from 'react';
import { FileKey2, ShieldCheck, ShieldAlert, Clock, CheckCircle2, Lock } from 'lucide-react';
import { useData } from '../data.jsx';
import { api, errorText } from '../api.js';
import { Loading } from '../useApi.jsx';
import {
  Card,
  CardHeader,
  Empty,
  MetricStrip,
  PageHeader,
  Panel,
  Segmented,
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
    <div className="space-y-4">
      <PageHeader
        icon={FileKey2}
        iconTone={critical.length ? 'orange' : 'blue'}
        title="Certificati TLS"
        subtitle={`Controllo automatico su tutti i nodi Proxmox VE e PBS · avviso a ${warnDays}g, critico a ${critDays}g`}
      />

      {/* Unica striscia telemetrica compatta */}
      <MetricStrip
        ariaLabel="Riepilogo certificati TLS"
        items={[
          {
            icon: FileKey2,
            label: 'Certificati',
            value: `${items.length}`,
            sub: `su ${servers.length} server`,
            ring: items.length ? validPct : undefined,
            ringInvert: true,
            status: critical.length ? 'critical' : warning.length ? 'warning' : 'ok',
            active: filter === 'all',
            onClick: () => setFilter('all'),
          },
          {
            icon: ShieldCheck,
            label: 'Validi (> 30g)',
            value: `${valid.length}`,
            sub: 'Nessuna azione',
            status: 'ok',
            active: filter === 'ok',
            onClick: () => setFilter('ok'),
          },
          {
            icon: Clock,
            label: `In scadenza (≤ ${warnDays}g)`,
            value: `${warning.length}`,
            sub: warning.length ? 'Rinnovo consigliato' : 'Tutto regolare',
            status: warning.length ? 'warning' : 'ok',
            active: filter === 'expiring',
            onClick: () => setFilter('expiring'),
          },
          {
            icon: ShieldAlert,
            label: `Urgenti (≤ ${critDays}g)`,
            value: `${critical.length}`,
            sub: critical.length ? 'Rinnova subito' : 'Nessun urgente',
            status: critical.length ? 'critical' : 'ok',
            onClick: () => setFilter('expiring'),
          },
        ]}
      />

      {/* Semaforo sintetico 1 riga + nota Caddy VPS */}
      <div className="card relative flex flex-wrap items-center justify-between gap-3 overflow-hidden px-4 py-2.5 text-xs">
        <span
          aria-hidden="true"
          className={`absolute inset-y-0 left-0 w-1 ${
            critical.length ? 'bg-crit' : warning.length ? 'bg-warn' : 'bg-ok'
          }`}
        />
        <div className="flex items-center gap-2.5 pl-2 text-fg">
          {expiring.length ? (
            <ShieldAlert className={`h-4 w-4 shrink-0 ${critical.length ? 'text-crit' : 'text-warn'}`} />
          ) : (
            <ShieldCheck className="h-4 w-4 shrink-0 text-ok" />
          )}
          <span>
            <strong>
              {critical.length
                ? `${critical.length} ${critical.length === 1 ? 'certificato urgente' : 'certificati urgenti'} da rinnovare`
                : warning.length
                  ? `${warning.length} ${warning.length === 1 ? 'certificato in scadenza' : 'certificati in scadenza'}`
                  : 'Tutti i certificati Proxmox sono al sicuro'}
            </strong>
            {expiring.length ? ' · guida 1-2-3 pronta qui sotto, zero spegnimenti.' : ''}
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-ok/12 px-2.5 py-0.5 text-[11px] font-medium text-ok">
          <Lock className="h-3 w-3" /> HTTPS Pannello VPS: rinnovo automatico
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
                className="flex-wrap"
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
          <div className="space-y-4 p-5">
            {shown.length ? (
              shown.map(({ key, server, cert }) => (
                <CertRow
                  key={key}
                  cert={cert}
                  serverType={server.type}
                  serverMode={server.mode}
                  serverGuiUrl={server.guiUrl}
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
