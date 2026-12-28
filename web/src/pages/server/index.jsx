import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  RefreshCw,
  Archive,
  ArrowLeft,
  PowerOff,
  Settings2,
  Network,
  CircuitBoard,
  Wrench,
  MapPin,
  List,
  LayoutGrid,
} from 'lucide-react';
import AgentModal from '../../components/AgentModal.jsx';
import { BackupsCard } from '../../components/backups.jsx';
import { TrendsCard } from '../../components/trends.jsx';
import { StorageRaidTopology } from '../../components/StorageRaidTopology.jsx';
import { DriveBayView } from '../../components/DriveBayView.jsx';
import { api, errorText } from '../../api.js';
import { useData } from '../../data.jsx';
import { Loading, useApi } from '../../useApi.jsx';
import {
  Panel,
  StatusBadge,
  TypeBadge,
  MaintenanceBadge,
  ViewSwitch,
  useTitle,
} from '../../components/ui.jsx';
import { ago, until } from '../../format.js';
import { MaintenanceButton } from './MaintenanceButton.jsx';
import { HwCard } from './HwCard.jsx';
import { Details } from './Details.jsx';

export default function ServerDetail() {
  const { id } = useParams();
  const { overview, refresh: refreshAll } = useData();
  // si aggiorna insieme alla panoramica; cambiando server non si mostra il vecchio
  const { data, error, reload: load } = useApi(`/servers/${id}`, { refreshOn: overview });
  const [busy, setBusy] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const [agentOpen, setAgentOpen] = useState(false);
  const [view, setView] = useState('list');
  useTitle(data?.server.name);

  const forceRefresh = async () => {
    setBusy(true);
    setRefreshError('');
    try {
      await api.post(`/servers/${id}/refresh`);
      await Promise.all([load(), refreshAll()]);
    } catch (err) {
      setRefreshError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (!data && error)
    return (
      <Panel className="mx-auto mt-10 max-w-lg p-6 text-center">
        <h1 className="font-semibold">Server non disponibile</h1>
        <p role="alert" className="mt-1 text-sm text-muted">
          {error}
        </p>
        <Link to="/" className="btn-ghost mt-5">
          <ArrowLeft className="h-4 w-4" /> Torna alla panoramica
        </Link>
      </Panel>
    );
  if (!data) return <Loading />;
  const { server, snapshot: s, thresholds, maintenance } = data;
  const status = s?.status || 'pending';

  return (
    <>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <span
            className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br text-white ${
              server.type === 'pbs'
                ? 'from-[#06b6d4] to-[#0284c7] shadow-[0_8px_20px_-6px_rgb(6_182_212/0.5)]'
                : 'from-[#f97316] to-[#ea580c] shadow-[0_8px_20px_-6px_rgb(249_115_22/0.5)]'
            }`}
          >
            {server.type === 'pbs' ? <Archive className="h-6 w-6" /> : <Network className="h-6 w-6" />}
          </span>
          <div>
            {server.site && (
              <p className="mb-0.5 flex items-center gap-1 text-xs text-muted">
                <MapPin className="h-3 w-3" /> {server.site}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{server.name}</h1>
              <TypeBadge type={server.type} />
              <StatusBadge status={status} />
              {server.profile === 'essential' && (
                <span className="rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-xs text-muted">
                  Essenziale (online, dischi, RAID)
                </span>
              )}
              <MaintenanceBadge untilIso={maintenance?.until} />
            </div>
            <p className="mt-1 font-mono text-xs text-muted">
              {server.mode === 'agent' ? 'collegato tramite agent' : `https://${server.host}:${server.port}`}
              {s?.version && ` · ${s.version}`}
              {s?.cluster &&
                ` · cluster "${s.cluster.name}" ${s.cluster.quorate ? '(quorum OK)' : '(SENZA QUORUM)'}`}
            </p>
            <p className="mt-0.5 text-xs text-faint">
              {server.mode === 'agent'
                ? s?.lastReportAt
                  ? `Dati ricevuti ${ago(s.lastReportAt)}`
                  : "In attesa del primo invio dell'agent"
                : `Ultimo controllo ${ago(s?.lastCheck)}${s?.latencyMs != null ? ` · latenza API ${s.latencyMs} ms` : ''}`}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <MaintenanceButton
            serverId={server.id}
            active={Boolean(maintenance)}
            onChange={() => Promise.all([load(), refreshAll()])}
          />
          <button className="btn-ghost" onClick={() => setAgentOpen(true)}>
            <CircuitBoard className="h-4 w-4" /> {server.mode === 'agent' ? 'Collega nodi' : 'Agent RAID'}
          </button>
          <Link to={`/settings?edit=${server.id}`} className="btn-ghost">
            <Settings2 className="h-4 w-4" /> Modifica
          </Link>
          <button className="btn-primary" onClick={forceRefresh} disabled={busy}>
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} /> Verifica ora
          </button>
        </div>
      </div>

      {refreshError && (
        <p
          role="alert"
          className="mb-6 rounded-xl border border-crit/30 bg-crit/10 px-4 py-3 text-sm text-crit"
        >
          Verifica non riuscita: {refreshError}
        </p>
      )}
      {maintenance && (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-info/30 bg-info/10 px-4 py-3 text-sm text-info">
          <Wrench className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Server in manutenzione fino alle {until(maintenance.until)}: le notifiche sono silenziate. I
            problemi ancora presenti alla fine ti verranno notificati.
          </span>
        </div>
      )}
      {!s ? (
        <Panel className="p-6 text-sm text-muted">Primo controllo in corso…</Panel>
      ) : !s.reachable ? (
        <div className="space-y-6">
          <Panel className="flex items-start gap-4 border-off/40 p-6">
            <PowerOff className="h-6 w-6 shrink-0 text-off" />
            <div>
              <h2 className="font-semibold">
                {server.mode === 'agent' ? 'Nessun dato dalla sede' : 'Server non raggiungibile'}
              </h2>
              <p className="mt-1 text-sm text-muted">{s.error}</p>
              <p className="mt-3 text-xs text-faint">
                {server.mode === 'agent' ? (
                  <>
                    Verifica che i nodi siano accesi e che la sede abbia la connessione a internet. Per
                    provare l'invio, sul nodo esegui <span className="font-mono">proxpulse-agent test</span>.
                  </>
                ) : (
                  `Verifica che il server sia acceso, che la porta ${server.port} sia raggiungibile da ProxPulse e che il token API sia valido.`
                )}
              </p>
            </div>
          </Panel>
          {s.hwraid?.length > 0 && (
            <HwCard s={s} thresholds={thresholds} onAgent={() => setAgentOpen(true)} />
          )}
        </div>
      ) : (
        <>
          <div className="mb-5">
            <ViewSwitch
              label="Modalità pagina server"
              value={view}
              onChange={setView}
              options={[
                { id: 'list', label: 'Dettagli', icon: List },
                { id: 'bays', label: 'Bay dischi', icon: LayoutGrid },
                { id: 'map', label: 'Mappa RAID', icon: Network },
              ]}
            />
          </div>
          {view === 'map' ? (
            <StorageRaidTopology
              servers={[s]}
              thresholds={thresholds}
              title={`${server.name} · Topologia Storage, RAID e Dischi`}
            />
          ) : view === 'bays' ? (
            <DriveBayView servers={[s]} thresholds={thresholds} showServerLink={false} />
          ) : (
            <Details
              s={s}
              thresholds={thresholds}
              hwCard={<HwCard s={s} thresholds={thresholds} onAgent={() => setAgentOpen(true)} />}
              backupsCard={<BackupsCard s={s} server={server} thresholds={thresholds} onChange={load} />}
              trendsCard={<TrendsCard serverId={server.id} />}
            />
          )}
        </>
      )}
      {agentOpen && (
        <AgentModal
          server={server}
          onClose={() => {
            setAgentOpen(false);
            load();
          }}
        />
      )}
    </>
  );
}
