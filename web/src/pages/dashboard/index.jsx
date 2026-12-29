import { Suspense, lazy, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Server,
  HardDrive,
  ArrowUpRight,
  Plus,
  ShieldAlert,
  ShieldCheck,
  MapPin,
  LayoutDashboard,
  LayoutGrid,
  Network,
  Cpu,
  FileKey2,
  Globe,
  FileText,
  Boxes,
  Layers,
  CheckCircle2,
  AlertTriangle,
  WifiOff,
} from 'lucide-react';
import { useData } from '../../data.jsx';
import {
  Panel,
  RingGauge,
  Segmented,
  StatusBadge,
  StatusDot,
  TypeBadge,
  Empty,
  PageHeader,
  ViewSwitch,
} from '../../components/ui.jsx';
import { Loading } from '../../useApi.jsx';
import { ProblemServers, hasProblems } from '../../components/ProblemServers.jsx';

// Caricamento su richiesta: la vista Sedi si apre istantaneamente senza scaricare mappe SVG e Report PDF
const InfraTopology = lazy(() =>
  import('../../components/InfraTopology.jsx').then((m) => ({ default: m.InfraTopology })),
);
const ItalyGeoMap = lazy(() =>
  import('../../components/ItalyGeoMap.jsx').then((m) => ({ default: m.ItalyGeoMap })),
);
const HealthReportModal = lazy(() =>
  import('../../components/HealthReportModal.jsx').then((m) => ({ default: m.HealthReportModal })),
);
const QuickAddModal = lazy(() => import('../../components/QuickAddModal.jsx'));
import { groupBySite } from '../../sites.js';
import { ServerCard, plural } from './ServerCard.jsx';
import { FillingUp, fillingUpItems } from './FillingUp.jsx';
import { useSitesFilter } from './SitesFilter.jsx';
import { FirstRunWizard } from './FirstRunWizard.jsx';
import {
  certDaysLeft,
  certStatus,
  computeHealthScore,
  diskStatus,
  hwDriveStatus,
  poolStatus,
} from '../../../../shared/health.js';
import { pct } from '../../format.js';

/** Riepilogo sintetico dischi, RAID e RAM per ogni unità rack visuale nella scheda sede. */
function compactServerStats(s, thresholds) {
  const hwDrives = (s.hwraid || []).flatMap((h) => h.drives || []);
  const hwSerials = new Set(hwDrives.map((d) => d.serial).filter(Boolean));
  const uniqueDisks = (s.disks || []).filter((d) => !d.serial || !hwSerials.has(d.serial));
  const totalDisks = uniqueDisks.length + hwDrives.length;
  const failedDisks =
    uniqueDisks.filter((d) => diskStatus(d, thresholds) === 'critical').length +
    hwDrives.filter((d) => hwDriveStatus(d, thresholds) === 'critical').length;

  const hwArrays = (s.hwraid || []).flatMap((h) => h.arrays || []);
  const totalRaid = (s.pools || []).length + hwArrays.length;
  const badRaid =
    (s.pools || []).filter((p) => poolStatus(p) !== 'ok').length +
    hwArrays.filter((a) => a.health !== 'ok').length;

  const memNodes = (s.nodes || []).filter((n) => n.online && n.maxmem);
  const memPct = memNodes.length
    ? Math.round(
        pct(
          memNodes.reduce((a, n) => a + (n.mem || 0), 0),
          memNodes.reduce((a, n) => a + n.maxmem, 0),
        ),
      )
    : null;

  return { totalDisks, failedDisks, totalRaid, badRaid, memPct };
}

/** Scheda visuale pulita di una singola Sede con mini-unità rack interattive e anello RAM live. */
function SiteOverviewCard({ group, thresholds, onAddServer }) {
  const onlineCount = group.servers.filter((s) => s.reachable).length;
  const activeServers = group.servers.filter(
    (s) => s.enabled !== false && s.status !== 'disabled' && !s.pending && !s.awaitingAgent,
  );
  const allSiteOffline =
    activeServers.length >= 2 && activeServers.every((s) => !s.reachable && s.status === 'offline');
  const problemCount = group.servers.filter(hasProblems).length;
  const isCrit = group.status === 'critical' || group.status === 'offline';
  const isWarn = group.status === 'warning';
  const isOk = group.status === 'ok';

  const topIssue = group.servers
    .flatMap((s) => s.issues || [])
    .find((i) => i.severity === 'critical' || i.severity === 'offline' || i.severity === 'warning');

  return (
    <article className="card-interactive relative flex min-w-0 flex-col overflow-hidden">
      {/* Sottile barra luminosa superiore di stato: elegante, mai invasiva */}
      <span
        aria-hidden="true"
        className={`absolute inset-x-0 top-0 h-[2px] ${
          isCrit ? 'bg-crit' : isWarn ? 'bg-warn' : isOk ? 'bg-ok/80' : 'bg-faint'
        }`}
      />

      {/* Intestazione ariosa della Sede */}
      <div className="flex items-center justify-between gap-3 px-5 pb-3 pt-4">
        <Link
          to={`/sites/${encodeURIComponent(group.name)}`}
          className="group flex min-w-0 items-center gap-3"
        >
          <span
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
              isCrit
                ? 'bg-crit/12 text-crit'
                : isWarn
                  ? 'bg-warn/12 text-warn'
                  : isOk
                    ? 'bg-ok/12 text-ok'
                    : 'bg-surface-3 text-muted'
            }`}
          >
            <MapPin className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h3 className="truncate text-base font-bold tracking-tight text-fg group-hover:text-accent-text">
                {group.name}
              </h3>
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-faint transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent-text" />
            </div>
            <div className="text-xs text-muted">
              {allSiteOffline ? (
                <span className="font-semibold text-crit">
                  Connessione sede assente ({activeServers.length} server offline)
                </span>
              ) : (
                <>
                  {onlineCount}/{group.servers.length} online
                  {problemCount > 0 ? ` · ${problemCount} da controllare` : ' · operativa'}
                </>
              )}
            </div>
          </div>
        </Link>
        <StatusBadge status={group.status} />
      </div>

      {/* Mini unità rack 1U per ogni server della sede */}
      <ul className="flex-1 space-y-2 px-4 pb-4">
        {group.shown.map((s) => {
          const st = compactServerStats(s, thresholds);
          const isDisabled = s.enabled === false || s.status === 'disabled';
          const isAwaiting = Boolean(s.awaitingAgent);
          const isPending = Boolean(s.pending);
          const sCrit =
            s.status === 'critical' ||
            s.status === 'offline' ||
            (!s.reachable && !isPending && !isAwaiting && !isDisabled);
          const barColor = sCrit
            ? 'bg-crit'
            : s.status === 'warning'
              ? 'bg-warn'
              : isAwaiting
                ? 'bg-warn/80'
                : isPending || isDisabled || !s.reachable
                  ? 'bg-faint'
                  : 'bg-ok';
          return (
            <li key={s.id}>
              <Link
                to={`/servers/${s.id}`}
                className="group flex items-center justify-between gap-3 rounded-xl bg-surface-2/60 px-3.5 py-2.5 transition hover:bg-surface-3/70"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span aria-hidden="true" className={`h-7 w-1 shrink-0 rounded-full ${barColor}`} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-fg group-hover:text-accent-text">
                        {s.name}
                      </span>
                      <TypeBadge type={s.type} />
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted">
                      {!s.reachable ? (
                        isDisabled ? (
                          <span className="text-muted">Disattivato</span>
                        ) : isPending ? (
                          <span className="text-muted">Primo controllo…</span>
                        ) : isAwaiting ? (
                          <span className="font-medium text-warn">In attesa dell’agent</span>
                        ) : (
                          <span className="font-medium text-crit">Offline · nessun segnale</span>
                        )
                      ) : (
                        <>
                          <span className={st.failedDisks ? 'font-semibold text-crit' : ''}>
                            {st.failedDisks ? `${st.failedDisks} disco guasto` : `${st.totalDisks} dischi OK`}
                          </span>
                          {st.totalRaid > 0 && (
                            <span className={st.badRaid ? 'font-semibold text-crit' : ''}>
                              · {st.badRaid ? `${st.badRaid} RAID degradato` : 'RAID OK'}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {s.reachable && st.memPct !== null ? (
                    <RingGauge value={st.memPct} size={32} stroke={3} warn={85} crit={95} />
                  ) : (
                    <StatusDot status={s.status} size="h-2 w-2" pulse={sCrit} />
                  )}
                  <ArrowUpRight className="h-3.5 w-3.5 text-faint transition group-hover:text-accent-text" />
                </div>
              </Link>
            </li>
          );
        })}
      </ul>

      {/* Footer calmo e pulito */}
      <div className="flex items-center justify-between gap-2 border-t border-line/60 bg-surface-2/25 px-5 py-2.5 text-xs">
        {topIssue ? (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-muted">
            <AlertTriangle
              className={`h-3.5 w-3.5 shrink-0 ${
                topIssue.severity === 'critical' || topIssue.severity === 'offline'
                  ? 'text-crit'
                  : 'text-warn'
              }`}
            />
            <span className="truncate">{topIssue.message}</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 font-medium text-ok">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            Nessun problema
          </span>
        )}
        {!group.unassigned && onAddServer && (
          <button
            type="button"
            onClick={() => onAddServer(group.name)}
            className="shrink-0 font-medium text-muted transition hover:text-accent-text"
          >
            + Server
          </button>
        )}
      </div>
    </article>
  );
}

export default function Dashboard({ readOnly = false }) {
  const { overview, error } = useData();
  const [filter, setFilter] = useSitesFilter();
  const [view, setView] = useState('sites');
  const [addTarget, setAddTarget] = useState(
    /** @type {{ mode: 'choose' | 'site' | 'server', site?: string } | null} */ (null),
  );
  const [reportOpen, setReportOpen] = useState(false);

  if (!overview) return <Loading error={error} />;
  const { summary, servers, issues, thresholds } = overview;
  const active = issues.filter((i) => i.severity !== 'info');
  const critical = active.filter((i) => i.severity === 'critical' || i.severity === 'offline');
  const withProblems = servers.filter(hasProblems);
  const allGroups = groupBySite(servers);
  const groups = allGroups
    .map((g) => ({ ...g, shown: filter === 'problems' ? g.servers.filter(hasProblems) : g.servers }))
    .filter((g) => g.shown.length);

  if (!servers.length)
    return (
      <>
        <PageHeader
          icon={LayoutDashboard}
          iconTone="blue"
          title="Panoramica"
          subtitle="Stato in tempo reale e mappa visuale delle tue sedi Proxmox"
        />
        <FirstRunWizard
          readOnly={readOnly}
          onNewSite={() => setAddTarget({ mode: 'site' })}
          onNewServer={() => setAddTarget({ mode: 'server' })}
        />
        {addTarget && (
          <Suspense fallback={null}>
            <QuickAddModal
              initialMode={addTarget.mode}
              initialSite={addTarget.site}
              onClose={() => setAddTarget(null)}
            />
          </Suspense>
        )}
      </>
    );

  const globalHealth = computeHealthScore(servers, thresholds);
  const fillingItems = fillingUpItems(servers);
  const problemSitesCount = allGroups.filter((g) => g.servers.some(hasProblems)).length;

  const expiringCerts = servers
    .flatMap((s) =>
      (s.certs || [])
        .map((c) => ({
          serverId: s.id,
          node: c.node,
          status: certStatus(c, thresholds),
          days: certDaysLeft(c) ?? 0,
        }))
        .filter((x) => x.status === 'warning' || x.status === 'critical'),
    )
    .sort((a, b) => a.days - b.days);

  const heroStatus =
    critical.length > 0 || summary.servers.offline > 0 ? 'critical' : active.length > 0 ? 'warning' : 'ok';

  return (
    <div className="space-y-5">
      {/* Intestazione unificata con selettore vista integrato: zero spreco verticale */}
      <PageHeader
        icon={LayoutDashboard}
        iconTone="blue"
        title="Panoramica"
        subtitle={`${allGroups.length} ${allGroups.length === 1 ? 'sede' : 'sedi'} · ${summary.servers.online}/${summary.servers.total} server online`}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <ViewSwitch
              label="Modalità panoramica"
              value={view}
              onChange={setView}
              options={[
                { id: 'sites', label: 'Sedi', icon: MapPin },
                { id: 'map', label: 'Topologia Live', icon: Network },
                { id: 'geo', label: 'Mappa Italia', icon: Globe },
                { id: 'servers', label: 'Tutti i server', icon: LayoutGrid },
              ]}
            />
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="btn-ghost py-1.5 text-xs"
              title="Esporta un riepilogo completo in PDF o stampa"
            >
              <FileText className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Report PDF</span>
            </button>
          </div>
        }
      />

      {/* Banner dedicato se una sede intera (>= 2 server) ha perso connessione internet/VPN */}
      {(overview.siteOutages || []).length > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-crit/45 bg-crit/10 px-4 py-3.5 text-sm"
        >
          <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-crit" />
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-fg">
              {overview.siteOutages.length === 1
                ? `Connessione sede ${overview.siteOutages[0].site} assente`
                : `Connessione assente in ${overview.siteOutages.length} sedi`}
            </div>
            <p className="mt-0.5 text-xs text-muted">
              {overview.siteOutages
                .map(
                  (o) =>
                    `${o.site}: tutti i ${o.count} server offline contemporaneamente (${o.serverNames.join(', ')})`,
                )
                .join(' · ')}{' '}
              — probabile interruzione della linea internet o VPN della sede.
            </p>
          </div>
        </div>
      )}

      {/* Unica Striscia Salute Unificata (senza box annidati né bordi rossi urlanti) */}
      <section aria-label="Stato globale infrastruttura" className="card relative overflow-hidden">
        <span
          aria-hidden="true"
          className={`absolute inset-x-0 top-0 h-[2px] ${
            heroStatus === 'critical' ? 'bg-crit' : heroStatus === 'warning' ? 'bg-warn' : 'bg-ok'
          }`}
        />
        <div className="flex flex-col divide-y divide-line/60 xl:flex-row xl:items-stretch xl:divide-x xl:divide-y-0">
          {/* Sinistra: Anello Salute Luminoso + Verdetto chiaro */}
          <div className="flex items-center gap-4 px-5 py-3.5 xl:min-w-[380px]">
            <RingGauge value={globalHealth.score} size={52} stroke={4.5} invert warn={84} crit={60} glow />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {heroStatus === 'ok' ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-ok">
                    <ShieldCheck className="h-3.5 w-3.5" /> Tutto operativo
                  </span>
                ) : (
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider ${
                      heroStatus === 'critical' ? 'text-crit' : 'text-warn'
                    }`}
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    {problemSitesCount} {problemSitesCount === 1 ? 'sede richiede' : 'sedi richiedono'}{' '}
                    attenzione
                  </span>
                )}
              </div>
              <h2 className="mt-0.5 truncate text-base font-bold tracking-tight text-fg">
                {heroStatus === 'ok'
                  ? `Tutte le ${allGroups.length} sedi funzionano regolarmente`
                  : `${summary.servers.online} di ${summary.servers.total} server online · ${critical.length ? `${critical.length} critici` : `${active.length} avvisi`}`}
              </h2>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted">
                <span>
                  Nodi {summary.nodes.online}/{summary.nodes.total}
                </span>
                <span>·</span>
                <Link to="/guests" className="inline-flex items-center gap-1 hover:text-accent-text">
                  <Boxes className="h-3 w-3" /> {summary.guests.vmRunning} VM · {summary.guests.ctRunning} CT
                </Link>
                {expiringCerts.length > 0 && (
                  <>
                    <span>·</span>
                    <Link
                      to="/certs"
                      className="inline-flex items-center gap-1 font-semibold text-warn hover:underline"
                    >
                      <FileKey2 className="h-3 w-3" />
                      {expiringCerts.length} TLS (
                      {expiringCerts[0].days < 0 ? 'SCAD.' : `${expiringCerts[0].days}g`})
                    </Link>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Destra: 4 segmenti telemetrici puliti separati da sottili divisori */}
          <div className="grid flex-1 grid-cols-2 divide-y divide-line/60 sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <button
              type="button"
              onClick={() => setView('sites')}
              className="group flex min-w-0 flex-col justify-center px-4 py-3 text-left transition hover:bg-surface-2/60"
            >
              <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.11em] text-muted">
                <Server className={`h-3.5 w-3.5 ${summary.servers.offline ? 'text-crit' : 'text-ok'}`} />
                Server
              </span>
              <span className="mt-1 font-mono text-lg font-bold leading-tight text-fg">
                {summary.servers.online}/{summary.servers.total}
              </span>
              <span className="truncate text-[11px] text-muted">
                {summary.servers.offline ? `${summary.servers.offline} offline` : 'Tutti online'}
              </span>
            </button>

            <Link
              to="/disks"
              className={`group flex min-w-0 flex-col justify-center px-4 py-3 text-left transition hover:bg-surface-2/60 ${
                summary.disks.failed ? 'bg-crit/[0.04]' : ''
              }`}
            >
              <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.11em] text-muted">
                <HardDrive className={`h-3.5 w-3.5 ${summary.disks.failed ? 'text-crit' : 'text-ok'}`} />
                Dischi
              </span>
              <span
                className={`mt-1 truncate font-mono text-lg font-bold leading-tight ${
                  summary.disks.failed ? 'text-crit' : 'text-fg'
                }`}
              >
                {summary.disks.failed
                  ? plural(summary.disks.failed, 'guasto', 'guasti')
                  : `${summary.disks.ok}/${summary.disks.total}`}
              </span>
              <span className="truncate text-[11px] text-muted group-hover:text-accent-text">
                Bay dischi →
              </span>
            </Link>

            <Link
              to="/disks"
              className={`group flex min-w-0 flex-col justify-center px-4 py-3 text-left transition hover:bg-surface-2/60 ${
                summary.raid.problems ? 'bg-crit/[0.04]' : ''
              }`}
            >
              <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.11em] text-muted">
                <Layers className={`h-3.5 w-3.5 ${summary.raid.problems ? 'text-crit' : 'text-ok'}`} />
                RAID
              </span>
              <span
                className={`mt-1 truncate font-mono text-lg font-bold leading-tight ${
                  summary.raid.problems ? 'text-crit' : 'text-fg'
                }`}
              >
                {summary.raid.problems
                  ? `${summary.raid.problems} problemi`
                  : summary.raid.total
                    ? `${summary.raid.ok}/${summary.raid.total}`
                    : '—'}
              </span>
              <span className="truncate text-[11px] text-muted">ZFS e hardware</span>
            </Link>

            {critical.length > 0 ? (
              <Link
                to="/alerts"
                className="group flex min-w-0 flex-col justify-center bg-crit/[0.06] px-4 py-3 text-left transition hover:bg-crit/[0.11]"
              >
                <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.11em] text-crit">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Emergenze
                </span>
                <span className="mt-1 truncate font-mono text-lg font-bold leading-tight text-crit">
                  {critical.length} {critical.length === 1 ? 'critico' : 'critici'}
                </span>
                <span className="truncate text-[11px] text-fg/85">
                  <span className="sr-only">
                    {critical.length === 1 ? 'problema critico ' : 'problemi critici '}
                  </span>
                  {critical.length === 1 ? 'richiede' : 'richiedono'} attenzione →
                </span>
              </Link>
            ) : (
              <Link
                to="/alerts"
                className="group flex min-w-0 flex-col justify-center px-4 py-3 text-left transition hover:bg-surface-2/60"
              >
                <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.11em] text-muted">
                  <Cpu className="h-3.5 w-3.5 text-ok" />
                  Avvisi
                </span>
                <span className="mt-1 font-mono text-lg font-bold leading-tight text-fg">
                  {active.length}
                </span>
                <span className="truncate text-[11px] text-muted">
                  {active.length ? 'Apri avvisi →' : 'Tutto pulito'}
                </span>
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* SCENA ATTIVA (1 vista pulita alla volta con transizione fluida) */}
      {view === 'sites' && (
        <div key="tab-sites" className="pp-enter space-y-5">
          {/* Controlli filtro leggeri solo sopra la griglia sedi */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented
              label="Server da mostrare"
              className="flex-wrap"
              value={filter}
              onChange={setFilter}
              options={[
                ['all', `Tutti (${servers.length})`],
                ['problems', `Con problemi (${withProblems.length})`],
              ]}
            />
            {!readOnly && (
              <Link
                to="/settings"
                className="text-xs font-medium text-muted transition hover:text-accent-text"
              >
                Gestisci sedi e server →
              </Link>
            )}
          </div>

          <section aria-labelledby="dashboard-sites">
            <h2 id="dashboard-sites" className="sr-only">
              Sedi
            </h2>
            {groups.length ? (
              <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
                {groups.map((g) => (
                  <SiteOverviewCard
                    key={g.name}
                    group={g}
                    thresholds={thresholds}
                    onAddServer={readOnly ? null : (site) => setAddTarget({ mode: 'server', site })}
                  />
                ))}
              </div>
            ) : (
              <Panel>
                <Empty icon={Server} title="Nessun server con problemi">
                  Tutte le sedi collegate funzionano correttamente.
                </Empty>
              </Panel>
            )}
          </section>

          {/* Fascia priorità bilanciata sotto le sedi */}
          <div
            className={`grid grid-cols-1 items-start gap-5 ${fillingItems.length > 0 ? 'xl:grid-cols-12' : ''}`}
          >
            <div className={fillingItems.length > 0 ? 'min-w-0 xl:col-span-8' : 'min-w-0'}>
              <ProblemServers servers={servers} />
            </div>
            {fillingItems.length > 0 && (
              <div className="min-w-0 xl:col-span-4">
                <FillingUp servers={servers} />
              </div>
            )}
          </div>
        </div>
      )}

      {view === 'map' && (
        <div key="tab-map" className="pp-enter">
          <Suspense fallback={<Loading />}>
            <InfraTopology overview={overview} />
          </Suspense>
        </div>
      )}

      {view === 'geo' && (
        <div key="tab-geo" className="pp-enter">
          <Suspense fallback={<Loading />}>
            <ItalyGeoMap overview={overview} />
          </Suspense>
        </div>
      )}

      {view === 'servers' && (
        <section key="tab-servers" aria-label="Elenco completo server" className="pp-enter space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented
              label="Server da mostrare"
              className="flex-wrap"
              value={filter}
              onChange={setFilter}
              options={[
                ['all', `Tutti (${servers.length})`],
                ['problems', `Con problemi (${withProblems.length})`],
              ]}
            />
            {!readOnly && (
              <Link
                to="/settings"
                className="text-xs font-medium text-muted transition hover:text-accent-text"
              >
                Gestisci sedi e server →
              </Link>
            )}
          </div>
          {groups.length ? (
            <div className="space-y-6">
              {groups.map((g) => (
                <div key={g.name} className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <Link
                      to={`/sites/${encodeURIComponent(g.name)}`}
                      className="inline-flex items-center gap-2 text-sm font-bold text-fg hover:text-accent-text"
                    >
                      <MapPin className="h-4 w-4 text-accent-text" />
                      <h3>{g.name}</h3>
                      <StatusBadge status={g.status} />
                    </Link>
                    {!g.unassigned && !readOnly && (
                      <button
                        type="button"
                        className="btn-ghost px-2.5 py-1 text-xs"
                        onClick={() => setAddTarget({ mode: 'server', site: g.name })}
                      >
                        <Plus className="h-3.5 w-3.5" /> Server
                      </button>
                    )}
                  </div>
                  <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                    {g.shown.map((s) => (
                      <ServerCard key={s.id} s={s} thresholds={thresholds} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Panel>
              <Empty icon={Server} title="Nessun server con problemi">
                Tutte le sedi collegate funzionano correttamente.
              </Empty>
            </Panel>
          )}
        </section>
      )}

      {addTarget && (
        <Suspense fallback={null}>
          <QuickAddModal
            initialMode={addTarget.mode}
            initialSite={addTarget.site}
            onClose={() => setAddTarget(null)}
          />
        </Suspense>
      )}
      {reportOpen && (
        <Suspense fallback={null}>
          <HealthReportModal open={reportOpen} overview={overview} onClose={() => setReportOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
