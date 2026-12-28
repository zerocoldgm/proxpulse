import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Server,
  HardDrive,
  Database,
  ArrowUpRight,
  Plus,
  ShieldAlert,
  MapPin,
  LayoutDashboard,
  LayoutGrid,
  Network,
  Cpu,
  FileKey2,
  Globe,
  FileText,
  Activity,
  TrendingUp,
} from 'lucide-react';
import { useData } from '../../data.jsx';
import {
  Panel,
  Segmented,
  StatusBadge,
  Empty,
  PageHeader,
  ViewSwitch,
  VisualKpi,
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
import { certDaysLeft, certStatus, computeHealthScore } from '../../../../shared/health.js';

export default function Dashboard() {
  const { overview, error } = useData();
  const [filter, setFilter] = useSitesFilter();
  // Vista predefinita visuale: Topologia live in primo piano
  const [view, setView] = useState('map');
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
          subtitle="Mappa visuale e stato in tempo reale delle tue sedi Proxmox"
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

  const onlinePct = summary.servers.total
    ? Math.round((summary.servers.online / summary.servers.total) * 100)
    : 100;
  const disksHealthyPct = summary.disks.total
    ? Math.round(((summary.disks.total - summary.disks.failed) / summary.disks.total) * 100)
    : 100;
  const raidHealthyPct = summary.raid.total
    ? Math.round(((summary.raid.total - summary.raid.problems) / summary.raid.total) * 100)
    : 100;
  const nodesOnlinePct = summary.nodes.total
    ? Math.round((summary.nodes.online / summary.nodes.total) * 100)
    : 100;
  const globalHealth = computeHealthScore(servers, thresholds);
  const fillingItems = fillingUpItems(servers);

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

  const healthTone =
    globalHealth.score >= 85
      ? 'border-ok/35 bg-ok/10 text-ok'
      : globalHealth.score >= 60
        ? 'border-warn/40 bg-warn/10 text-warn'
        : 'border-crit/40 bg-crit/10 text-crit';

  /** Sezione incorniciata e ordinata delle Sedi e relativi server. */
  const sitesSection = (
    <section aria-labelledby="dashboard-sites" className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-2/45 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-accent-text" />
            <h2 id="dashboard-sites" className="text-sm font-semibold text-fg">
              Sedi
            </h2>
          </div>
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
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-ghost px-2.5 py-1.5 text-xs"
            onClick={() => setAddTarget({ mode: 'site' })}
          >
            <MapPin className="h-3.5 w-3.5" /> Nuova sede
          </button>
          <Link to="/settings" className="px-2 text-xs font-medium text-muted hover:text-accent-text">
            Gestisci tutte →
          </Link>
        </div>
      </div>

      {groups.length ? (
        <div className="divide-y divide-line">
          {groups.map((g) => (
            <div key={g.name} className="p-5">
              <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Link
                    to={`/sites/${encodeURIComponent(g.name)}`}
                    className="group inline-flex items-center gap-2 hover:text-accent-text"
                  >
                    <span className="grid h-7 w-7 place-items-center rounded-lg border border-line bg-surface-2 text-accent-text">
                      <MapPin className="h-3.5 w-3.5" />
                    </span>
                    <h3 className="font-bold text-fg group-hover:text-accent-text">{g.name}</h3>
                    <ArrowUpRight className="h-3.5 w-3.5 text-faint transition group-hover:text-accent-text" />
                  </Link>
                  <StatusBadge status={g.status} />
                  <span className="text-xs text-muted">
                    {g.servers.filter((s) => s.reachable).length}/{g.servers.length} online
                  </span>
                </div>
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
        <Empty icon={Server} title="Nessun server con problemi">
          Tutte le sedi collegate funzionano correttamente.
        </Empty>
      )}
    </section>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        icon={LayoutDashboard}
        iconTone="blue"
        title="Panoramica"
        subtitle={`${allGroups.length} ${allGroups.length === 1 ? 'sede' : 'sedi'} · ${summary.servers.online}/${summary.servers.total} server online · ${summary.guests.vmRunning + summary.guests.ctRunning} VM/CT attivi`}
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
            <ViewSwitch
              label="Modalità panoramica"
              value={view}
              onChange={setView}
              options={[
                { id: 'map', label: 'Topologia', icon: Network },
                { id: 'geo', label: 'Mappa Italia', icon: Globe },
                { id: 'cards', label: 'Schede', icon: LayoutGrid },
              ]}
            />
          </div>
        }
      />

      {/* ZONA 1: 4 indicatori chiave a colpo d'occhio */}
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <VisualKpi
          icon={Server}
          label="Server online"
          value={`${summary.servers.online}/${summary.servers.total}`}
          sub={
            summary.servers.offline
              ? `${summary.servers.offline} offline · ${summary.nodes.online}/${summary.nodes.total} nodi`
              : `${allGroups.length} ${allGroups.length === 1 ? 'sede' : 'sedi'}, tutti online`
          }
          ring={onlinePct}
          ringInvert
          status={summary.servers.offline ? 'critical' : 'ok'}
        />
        <VisualKpi
          icon={HardDrive}
          label="Dischi"
          value={
            summary.disks.failed
              ? plural(summary.disks.failed, 'guasto', 'guasti')
              : `${summary.disks.ok}/${summary.disks.total}`
          }
          sub={
            summary.disks.failed
              ? `su ${summary.disks.total} dischi · apri Bay dischi`
              : summary.disks.warn
                ? plural(summary.disks.warn, 'disco con avvisi', 'dischi con avvisi')
                : 'Tutti sani · apri Bay dischi'
          }
          ring={disksHealthyPct}
          ringInvert
          status={
            summary.disks.failed ? 'critical' : summary.disks.warn || summary.disks.worn ? 'warning' : 'ok'
          }
          to="/disks"
        />
        <VisualKpi
          icon={Database}
          label="Array RAID"
          value={
            summary.raid.problems
              ? `${summary.raid.problems} problemi`
              : summary.raid.total
                ? `${summary.raid.ok}/${summary.raid.total}`
                : 'Nessuno'
          }
          sub={
            summary.raid.problems
              ? `su ${summary.raid.total} array ZFS e hardware`
              : summary.raid.total
                ? `${summary.pools.total} ZFS · ${summary.raid.hw} hardware`
                : 'Nessun RAID rilevato'
          }
          ring={summary.raid.total ? raidHealthyPct : undefined}
          ringInvert
          status={summary.raid.problems ? 'critical' : 'ok'}
          to="/disks"
        />
        {critical.length > 0 ? (
          <VisualKpi
            icon={ShieldAlert}
            label="Attenzione immediata"
            value={`${critical.length} ${critical.length === 1 ? 'problema critico' : 'problemi critici'}`}
            sub={`${critical.length === 1 ? 'richiede' : 'richiedono'} attenzione · ${critical[0].server}`}
            status="critical"
            to="/alerts"
          />
        ) : (
          <VisualKpi
            icon={Cpu}
            label="Nodi attivi"
            value={`${summary.nodes.online}/${summary.nodes.total}`}
            sub={`${summary.guests.vmRunning} VM · ${summary.guests.ctRunning} CT attivi`}
            ring={nodesOnlinePct}
            ringInvert
            status={summary.nodes.online < summary.nodes.total ? 'critical' : 'ok'}
            to="/alerts"
          />
        )}
      </div>

      {/* Micro-barra compatta: Salute globale + Scadenze TLS + Storage in esaurimento (1 riga pulita) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-line bg-surface/80 px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono font-bold ${healthTone}`}
          >
            <Activity className="h-3.5 w-3.5" />
            Salute {globalHealth.score}/100
          </span>
          {expiringCerts.length > 0 && (
            <Link
              to="/certs"
              className="inline-flex items-center gap-1.5 rounded-full border border-warn/45 bg-warn/10 px-2.5 py-0.5 font-semibold text-warn transition hover:border-warn"
            >
              <FileKey2 className="h-3.5 w-3.5" />
              <span>
                {expiringCerts.length}{' '}
                {expiringCerts.length === 1 ? 'certificato TLS in scadenza' : 'certificati TLS in scadenza'}
              </span>
              <span className="font-mono">
                ({expiringCerts[0].node} {expiringCerts[0].days < 0 ? 'SCAD.' : `${expiringCerts[0].days}g`})
              </span>
            </Link>
          )}
          {fillingItems.length > 0 && (
            <a
              href="#priorita-operative"
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-2.5 py-0.5 font-medium text-muted transition hover:border-line-strong hover:text-fg"
            >
              <TrendingUp className="h-3.5 w-3.5 text-warn" />
              <span>
                {fillingItems.length}{' '}
                {fillingItems.length === 1 ? 'storage in riempimento' : 'storage in riempimento'}
              </span>
            </a>
          )}
        </div>
        <Link to="/guests" className="font-medium text-accent-text hover:underline">
          {summary.guests.vmRunning} VM · {summary.guests.ctRunning} CT attivi →
        </Link>
      </div>

      {/* ZONA 2: Palco principale unico (Topologia, Mappa Italia, oppure Schede in primo piano) */}
      {view === 'map' && <InfraTopology overview={overview} />}
      {view === 'geo' && <ItalyGeoMap overview={overview} />}
      {view === 'cards' && sitesSection}

      {/* ZONA 3: Priorità operative a 2 colonne bilanciate (Problemi + Spazio in esaurimento) */}
      <div
        id="priorita-operative"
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

      {/* Elenco ordinato delle Sedi (sotto le priorità quando sei in Topologia o Mappa Italia) */}
      {view !== 'cards' && sitesSection}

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
