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
  History,
  Wrench,
  MapPin,
  ExternalLink,
  Cpu,
  StickyNote,
  ChevronRight,
  SlidersHorizontal,
} from 'lucide-react';
import AgentModal from '../../components/AgentModal.jsx';
import { BackupsCard } from '../../components/backups.jsx';
import { EventTimeline } from '../../components/EventTimeline.jsx';
import { SlaBar } from '../../components/SlaBar.jsx';
import { TrendsCard } from '../../components/trends.jsx';
import { api, errorText } from '../../api.js';
import { useData } from '../../data.jsx';
import { Loading, useApi } from '../../useApi.jsx';
import {
  Card,
  CardHeader,
  Panel,
  StatusBadge,
  TypeBadge,
  MaintenanceBadge,
  useTitle,
} from '../../components/ui.jsx';
import { ago, until } from '../../format.js';
import { MaintenanceButton } from './MaintenanceButton.jsx';
import { HwCard } from './HwCard.jsx';
import { Details } from './Details.jsx';

export default function ServerDetail({ readOnly = false }) {
  const { id } = useParams();
  const { overview, refresh: refreshAll } = useData();
  const { data, error, reload: load } = useApi(`/servers/${id}`, { refreshOn: overview });
  const [busy, setBusy] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const [agentOpen, setAgentOpen] = useState(false);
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
  const { server, snapshot: s, thresholds, maintenance, recurringMaintenance, sla, events = [] } = data;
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
            <nav aria-label="Percorso" className="mb-1 flex flex-wrap items-center gap-1 text-xs text-muted">
              <Link to="/" className="transition hover:text-accent-text">
                Panoramica
              </Link>
              {server.site && (
                <>
                  <ChevronRight className="h-3 w-3 text-faint" aria-hidden="true" />
                  <Link
                    to={`/sites/${encodeURIComponent(server.site)}`}
                    className="inline-flex items-center gap-1 font-medium transition hover:text-accent-text"
                  >
                    <MapPin className="h-3 w-3" /> {server.site}
                  </Link>
                </>
              )}
              <ChevronRight className="h-3 w-3 text-faint" aria-hidden="true" />
              <span className="font-medium text-fg">{server.name}</span>
            </nav>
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
              {sla?.uptime30d != null && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold ${
                    sla.uptime30d >= 99.5
                      ? 'border-ok/35 bg-ok/10 text-ok'
                      : sla.uptime30d >= 98
                        ? 'border-warn/35 bg-warn/10 text-warn'
                        : 'border-crit/35 bg-crit/10 text-crit'
                  }`}
                  title="Affidabilità registrata negli ultimi 30 giorni"
                >
                  SLA 30g: {sla.uptime30d.toFixed(2)}%
                </span>
              )}
              {server.thresholdOverrides && Object.keys(server.thresholdOverrides).length > 0 && (
                <span
                  className="inline-flex items-center gap-1 rounded-full border border-warn/35 bg-warn/10 px-2 py-0.5 text-[11px] font-medium text-warn"
                  title="Questo server usa soglie personalizzate diverse da quelle globali"
                >
                  <SlidersHorizontal className="h-3 w-3" /> Soglie custom
                </span>
              )}
              {(server.tags || []).map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 font-mono text-[11px] text-accent-text"
                >
                  #{tag}
                </span>
              ))}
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
        <div className="flex flex-wrap items-center gap-1.5">
          {server.guiUrl && (
            <a
              href={server.guiUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-ghost border-accent/40 px-2.5 py-1.5 text-xs text-accent-text"
              title="Apri la pagina web di Proxmox in una nuova scheda"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Apri GUI
            </a>
          )}
          {server.bmcUrl && (
            <a
              href={server.bmcUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-ghost px-2.5 py-1.5 text-xs"
              title="Apri la console hardware iDRAC / iLO / IPMI"
            >
              <Cpu className="h-3.5 w-3.5" /> iDRAC / iLO
            </a>
          )}
          {!readOnly && (
            <>
              <MaintenanceButton
                serverId={server.id}
                active={Boolean(maintenance)}
                onChange={() => Promise.all([load(), refreshAll()])}
              />
              <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => setAgentOpen(true)}>
                <CircuitBoard className="h-3.5 w-3.5" />{' '}
                {server.mode === 'agent' ? 'Collega nodi' : 'Agent RAID'}
              </button>
              <Link to={`/settings?edit=${server.id}`} className="btn-ghost px-2.5 py-1.5 text-xs">
                <Settings2 className="h-3.5 w-3.5" /> Modifica
              </Link>
              <button className="btn-primary px-3 py-1.5 text-xs" onClick={forceRefresh} disabled={busy}>
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} /> Verifica ora
              </button>
            </>
          )}
        </div>
      </div>

      {server.notes && (
        <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-line bg-surface-2/60 px-4 py-3 text-xs text-muted">
          <StickyNote className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" />
          <span className="leading-relaxed text-fg/90">{server.notes}</span>
        </div>
      )}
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
      {!maintenance && recurringMaintenance && (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-info/30 bg-info/10 px-4 py-3 text-sm text-info">
          <Wrench className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Finestra di manutenzione ricorrente attiva ({recurringMaintenance.label},{' '}
            {recurringMaintenance.from}–{recurringMaintenance.to}): le notifiche sono silenziate fino al
            termine della finestra.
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
        <Details
          s={s}
          thresholds={thresholds}
          onRefresh={forceRefresh}
          refreshing={busy}
          hwCard={<HwCard s={s} thresholds={thresholds} onAgent={() => setAgentOpen(true)} />}
          backupsCard={<BackupsCard s={s} server={server} thresholds={thresholds} onChange={load} />}
          slaCard={<SlaBar sla={sla} />}
          trendsCard={<TrendsCard serverId={server.id} />}
          eventsCard={
            events.length > 0 ? (
              <Card>
                <CardHeader
                  icon={History}
                  title="Cronologia recente del server"
                  subtitle="Problemi, sostituzioni disco e manutenzioni registrate"
                />
                <EventTimeline events={events} showServer={false} />
              </Card>
            ) : null
          }
          eventsCount={events.length}
        />
      )}
      {!s?.reachable && events.length > 0 && (
        <Card className="mt-6">
          <CardHeader
            icon={History}
            title="Cronologia recente del server"
            subtitle="Problemi, sostituzioni disco e manutenzioni registrate"
          />
          <EventTimeline events={events} showServer={false} />
        </Card>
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
