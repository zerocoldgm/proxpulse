import { useState } from 'react';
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
import { InfraTopology } from '../../components/InfraTopology.jsx';
import { ItalyGeoMap } from '../../components/ItalyGeoMap.jsx';
import { HealthReportModal } from '../../components/HealthReportModal.jsx';
import QuickAddModal from '../../components/QuickAddModal.jsx';
import { Loading } from '../../useApi.jsx';
import { ProblemServers, hasProblems } from '../../components/ProblemServers.jsx';
import { groupBySite } from '../../sites.js';
import { ServerCard, plural } from './ServerCard.jsx';
import { FillingUp, fillingUpItems } from './FillingUp.jsx';
import { useSitesFilter } from './SitesFilter.jsx';
import {
  certDaysLeft,
  certStatus,
  computeHealthScore,
  diskStatus,
  hwDriveStatus,
  poolStatus,
} from '../../../../shared/health.js';
import { pct } from '../../format.js';

/** Riepilogo sintetico dischi e RAID per la riga compatta del server nella scheda sede. */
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

/** Scheda pulita e ariosa di una singola Sede con elenco compatto dei suoi server. */
function SiteOverviewCard({ group, thresholds, onAddServer }) {
  const onlineCount = group.servers.filter((s) => s.reachable).length;
  const problemCount = group.servers.filter(hasProblems).length;
  const isCrit = group.status === 'critical' || group.status === 'offline';
  const isWarn = group.status === 'warning';

  const topIssue = group.servers
    .flatMap((s) => s.issues || [])
    .find((i) => i.severity === 'critical' || i.severity === 'offline' || i.severity === 'warning');

  return (
    <article
      className={`card flex min-w-0 flex-col overflow-hidden ${
        isCrit ? 'border-crit/45' : isWarn ? 'border-warn/40' : 'border-line'
      }`}
    >
      {/* Intestazione della Sede */}
      <div
        className={`flex items-center justify-between gap-2 border-b border-line px-4 py-3.5 ${
          isCrit
            ? 'bg-gradient-to-r from-crit/[0.1] via-surface to-surface'
            : isWarn
              ? 'bg-gradient-to-r from-warn/[0.08] via-surface to-surface'
              : 'bg-surface-2/40'
        }`}
      >
        <Link
          to={`/sites/${encodeURIComponent(group.name)}`}
          className="group flex min-w-0 items-center gap-2.5"
        >
          <span
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl border ${
              isCrit
                ? 'border-crit/40 bg-crit/15 text-crit'
                : isWarn
                  ? 'border-warn/40 bg-warn/15 text-warn'
                  : 'border-ok/35 bg-ok/15 text-ok'
            }`}
          >
            <MapPin className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h3 className="truncate text-base font-bold text-fg group-hover:text-accent-text">
                {group.name}
              </h3>
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-faint transition group-hover:text-accent-text" />
            </div>
            <div className="text-xs text-muted">
              {onlineCount}/{group.servers.length} server online
              {problemCount > 0 ? ` · ${problemCount} da controllare` : ' · tutto regolare'}
            </div>
          </div>
        </Link>
        <StatusBadge status={group.status} />
      </div>

      {/* Lista compatta e ordinata dei server della sede */}
      <ul className="flex-1 divide-y divide-line/60">
        {group.shown.map((s) => {
          const st = compactServerStats(s, thresholds);
          return (
            <li key={s.id}>
              <Link
                to={`/servers/${s.id}`}
                className="group flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-surface-2/60"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <StatusDot
                    status={s.status}
                    size="h-2.5 w-2.5"
                    pulse={s.status === 'critical' || s.status === 'offline'}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-fg group-hover:text-accent-text">
                        {s.name}
                      </span>
                      <TypeBadge type={s.type} />
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted">
                      {!s.reachable ? (
                        <span className="font-medium text-crit">
                          {s.pending ? 'Primo controllo…' : 'Offline · nessun dato'}
                        </span>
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
                          {st.memPct !== null && <span>· RAM {st.memPct}%</span>}
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-faint transition group-hover:text-accent-text" />
              </Link>
            </li>
          );
        })}
      </ul>

      {/* Footer pulito: stato sintetico + azione rapida */}
      <div className="flex items-center justify-between gap-2 border-t border-line/80 bg-surface-2/30 px-4 py-2.5 text-xs">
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
        {!group.unassigned && (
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

export default function Dashboard() {
  const { overview, error } = useData();
  const [filter, setFilter] = useSitesFilter();
  // Vista predefinita pulita: Sedi ordinate a schede (una vista alla volta: zero cozzaglia!)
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
        <Panel>
          <Empty icon={Server} title="Inizia collegando la tua prima sede">
            Crea una sede e ottieni un solo comando da incollare sui tuoi server Proxmox VE e Backup Server:
            compariranno automaticamente qui.
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              <button type="button" className="btn-primary" onClick={() => setAddTarget({ mode: 'site' })}>
                <MapPin className="h-4 w-4" /> Nuova sede
              </button>
              <button type="button" className="btn-ghost" onClick={() => setAddTarget({ mode: 'server' })}>
                <Plus className="h-4 w-4" /> Singolo server
              </button>
            </div>
          </Empty>
        </Panel>
        {addTarget && (
          <QuickAddModal
            initialMode={addTarget.mode}
            initialSite={addTarget.site}
            onClose={() => setAddTarget(null)}
          />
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
    <div className="space-y-6">
      <PageHeader
        icon={LayoutDashboard}
        iconTone="blue"
        title="Panoramica"
        subtitle={`${allGroups.length} ${allGroups.length === 1 ? 'sede' : 'sedi'} · ${summary.servers.online}/${summary.servers.total} server online`}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="btn-ghost py-1.5 text-xs"
              title="Esporta un riepilogo completo in PDF o stampa"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Report PDF</span>
            </button>
            <button
              type="button"
              onClick={() => setAddTarget({ mode: 'site' })}
              className="btn-primary py-1.5 text-xs"
            >
              <MapPin className="h-3.5 w-3.5" />
              <span>Nuova sede</span>
            </button>
          </div>
        }
      />

      {/* 1. CRUSCOTTO SALUTE UNIFICATO (1 solo pannello ordinato invece di 5 blocchi sparsi) */}
      <section
        aria-label="Stato globale infrastruttura"
        className={`card overflow-hidden ${
          heroStatus === 'critical'
            ? 'border-crit/40'
            : heroStatus === 'warning'
              ? 'border-warn/40'
              : 'border-ok/35'
        }`}
      >
        <div className="flex flex-col gap-5 p-5 lg:flex-row lg:items-center lg:justify-between">
          {/* Sinistra: Anello Indice Salute + Verdetto chiaro */}
          <div className="flex items-center gap-4">
            <RingGauge value={globalHealth.score} size={64} stroke={5} invert warn={84} crit={60} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {heroStatus === 'ok' ? (
                  <span className="inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-ok">
                    <ShieldCheck className="h-3.5 w-3.5" /> Tutto operativo
                  </span>
                ) : (
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wider ${
                      heroStatus === 'critical' ? 'text-crit' : 'text-warn'
                    }`}
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    {problemSitesCount} {problemSitesCount === 1 ? 'sede richiede' : 'sedi richiedono'}{' '}
                    attenzione
                  </span>
                )}
              </div>
              <h2 className="mt-0.5 text-lg font-bold tracking-tight text-fg">
                {heroStatus === 'ok'
                  ? `Tutte le ${allGroups.length} sedi funzionano regolarmente`
                  : `${summary.servers.online} di ${summary.servers.total} server online · ${critical.length ? `${critical.length} critici` : `${active.length} avvisi`}`}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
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
                      {expiringCerts.length}{' '}
                      {expiringCerts.length === 1 ? 'certificato TLS' : 'certificati TLS'} (
                      {expiringCerts[0].days < 0 ? 'SCAD.' : `${expiringCerts[0].days}g`})
                    </Link>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Destra: 4 indicatori vitali compatti e cliccabili */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:w-auto lg:min-w-[490px]">
            <button
              type="button"
              onClick={() => setView('sites')}
              className="flex flex-col justify-between rounded-xl border border-line bg-surface-2/60 p-3 text-left transition hover:border-line-strong"
            >
              <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted">
                <Server className={`h-3.5 w-3.5 ${summary.servers.offline ? 'text-crit' : 'text-ok'}`} />
                Server
              </span>
              <span className="mt-1.5 font-mono text-base font-bold text-fg">
                {summary.servers.online}/{summary.servers.total}
              </span>
              <span className="text-[11px] text-muted">
                {summary.servers.offline ? `${summary.servers.offline} offline` : 'Tutti online'}
              </span>
            </button>

            <Link
              to="/disks"
              className={`flex flex-col justify-between rounded-xl border p-3 text-left transition hover:border-line-strong ${
                summary.disks.failed ? 'border-crit/45 bg-crit/[0.07]' : 'border-line bg-surface-2/60'
              }`}
            >
              <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted">
                <HardDrive className={`h-3.5 w-3.5 ${summary.disks.failed ? 'text-crit' : 'text-ok'}`} />
                Dischi
              </span>
              <span
                className={`mt-1.5 font-mono text-base font-bold ${summary.disks.failed ? 'text-crit' : 'text-fg'}`}
              >
                {summary.disks.failed
                  ? plural(summary.disks.failed, 'guasto', 'guasti')
                  : `${summary.disks.ok}/${summary.disks.total}`}
              </span>
              <span className="text-[11px] text-muted">Apri Bay dischi →</span>
            </Link>

            <Link
              to="/disks"
              className={`flex flex-col justify-between rounded-xl border p-3 text-left transition hover:border-line-strong ${
                summary.raid.problems ? 'border-crit/45 bg-crit/[0.07]' : 'border-line bg-surface-2/60'
              }`}
            >
              <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted">
                <Layers className={`h-3.5 w-3.5 ${summary.raid.problems ? 'text-crit' : 'text-ok'}`} />
                RAID
              </span>
              <span
                className={`mt-1.5 font-mono text-base font-bold ${summary.raid.problems ? 'text-crit' : 'text-fg'}`}
              >
                {summary.raid.problems
                  ? `${summary.raid.problems} problemi`
                  : summary.raid.total
                    ? `${summary.raid.ok}/${summary.raid.total}`
                    : '—'}
              </span>
              <span className="text-[11px] text-muted">ZFS e hardware</span>
            </Link>

            {critical.length > 0 ? (
              <Link
                to="/alerts"
                className="flex flex-col justify-between rounded-xl border border-crit/50 bg-crit/10 p-3 text-left transition hover:border-crit"
              >
                <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-crit">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Emergenze
                </span>
                <span className="mt-1.5 font-mono text-base font-bold text-crit">
                  {critical.length} {critical.length === 1 ? 'problema critico' : 'problemi critici'}
                </span>
                <span className="text-[11px] text-fg/85">
                  {critical.length === 1 ? 'richiede' : 'richiedono'} attenzione →
                </span>
              </Link>
            ) : (
              <Link
                to="/alerts"
                className="flex flex-col justify-between rounded-xl border border-line bg-surface-2/60 p-3 text-left transition hover:border-line-strong"
              >
                <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted">
                  <Cpu className="h-3.5 w-3.5 text-ok" />
                  Avvisi
                </span>
                <span className="mt-1.5 font-mono text-base font-bold text-fg">{active.length}</span>
                <span className="text-[11px] text-muted">
                  {active.length ? 'Apri avvisi →' : 'Tutto pulito'}
                </span>
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* 2. SELETTORE PULITO DI VISTA (Una sola vista alla volta: zero sovraccarico!) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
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

        {(view === 'sites' || view === 'servers') && (
          <div className="flex flex-wrap items-center gap-2">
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
            <Link to="/settings" className="px-1.5 text-xs font-medium text-muted hover:text-accent-text">
              Gestisci →
            </Link>
          </div>
        )}
      </div>

      {/* 3. CONTENUTO DEDICATO DELLA VISTA SCELTA */}
      {view === 'sites' && (
        <div className="space-y-6">
          {/* Griglia ordinata: 1 scheda pulita per ogni Sede */}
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
                    onAddServer={(site) => setAddTarget({ mode: 'server', site })}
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

          {/* Fascia priorità a 2 colonne: solo ciò che richiede attenzione */}
          <div
            className={`grid grid-cols-1 items-start gap-6 ${fillingItems.length > 0 ? 'xl:grid-cols-12' : ''}`}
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

      {view === 'map' && <InfraTopology overview={overview} />}

      {view === 'geo' && <ItalyGeoMap overview={overview} />}

      {view === 'servers' && (
        <section aria-label="Elenco completo server">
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
                      <span>{g.name}</span>
                      <StatusBadge status={g.status} />
                    </Link>
                    {!g.unassigned && (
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
        <QuickAddModal
          initialMode={addTarget.mode}
          initialSite={addTarget.site}
          onClose={() => setAddTarget(null)}
        />
      )}
      <HealthReportModal open={reportOpen} overview={overview} onClose={() => setReportOpen(false)} />
    </div>
  );
}
