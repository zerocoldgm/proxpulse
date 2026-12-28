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
} from 'lucide-react';
import { useData } from '../../data.jsx';
import {
  Panel,
  Segmented,
  StatusBadge,
  RingGauge,
  Empty,
  PageHeader,
  ViewSwitch,
  tone,
} from '../../components/ui.jsx';
import { InfraTopology } from '../../components/InfraTopology.jsx';
import QuickAddModal from '../../components/QuickAddModal.jsx';
import { Loading } from '../../useApi.jsx';
import { ProblemServers, hasProblems } from '../../components/ProblemServers.jsx';
import { groupBySite } from '../../sites.js';
import { ServerCard, plural } from './ServerCard.jsx';
import { FillingUp } from './FillingUp.jsx';
import { useSitesFilter } from './SitesFilter.jsx';

/**
 * Riquadro KPI visuale con anello di salute circolare (RingGauge) o stato critico evidenziato.
 * @param {{
 *   icon: import('react').ElementType,
 *   label: string,
 *   value: string,
 *   sub: string,
 *   ring?: number,
 *   ringInvert?: boolean,
 *   status?: string,
 *   to?: string,
 * }} props
 */
function VisualKpi({ icon: Icon, label, value, sub, ring, ringInvert = false, status = 'ok', to }) {
  const t = tone(status);
  const bad = status === 'critical' || status === 'offline';
  const warn = status === 'warning';
  const content = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
            <Icon className={`h-3.5 w-3.5 shrink-0 ${t.text}`} />
            <span className="truncate">{label}</span>
          </div>
          <div
            className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${bad ? 'text-crit' : ''}`}
          >
            {value}
          </div>
        </div>
        {typeof ring === 'number' && (
          <RingGauge
            value={ring}
            size={44}
            stroke={3.5}
            invert={ringInvert}
            warn={ringInvert ? 99 : 85}
            crit={ringInvert ? 80 : 95}
          />
        )}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
        <span className="truncate">{sub}</span>
        {to && (
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-faint transition group-hover:text-accent-text" />
        )}
      </div>
    </>
  );

  const cls = `card group flex flex-col justify-between p-4 transition ${
    bad
      ? 'border-crit/40 bg-gradient-to-br from-crit/12 via-surface to-surface hover:border-crit/70'
      : warn
        ? 'border-warn/35 hover:border-warn/60'
        : 'hover:border-line-strong'
  }`;

  return to ? (
    <Link to={to} className={cls}>
      {content}
    </Link>
  ) : (
    <div className={cls}>{content}</div>
  );
}

export default function Dashboard() {
  const { overview, error } = useData();
  const [filter, setFilter] = useSitesFilter();
  // Vista predefinita visuale: Mappa topologica in primo piano con le schede sedi subito sotto
  const [view, setView] = useState('map');
  const [addTarget, setAddTarget] = useState(
    /** @type {{ mode: 'choose' | 'site' | 'server', site?: string } | null} */ (null),
  );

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

  return (
    <>
      <PageHeader
        icon={LayoutDashboard}
        iconTone="blue"
        title="Panoramica"
        subtitle={`${allGroups.length} ${allGroups.length === 1 ? 'sede' : 'sedi'} · ${summary.servers.online}/${summary.servers.total} server online · ${summary.disks.total} dischi monitorati`}
        right={
          <ViewSwitch
            label="Modalità panoramica"
            value={view}
            onChange={setView}
            options={[
              { id: 'map', label: 'Mappa', icon: Network },
              { id: 'cards', label: 'Schede', icon: LayoutGrid },
            ]}
          />
        }
      />

      {/* 4 indicatori visuali compatti con anelli di salute */}
      <div className="mb-6 grid grid-cols-2 gap-4 xl:grid-cols-4">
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

      {/* Protagonista visuale: Mappa Topologica Interattiva */}
      {view === 'map' && (
        <div className="mb-8">
          <InfraTopology overview={overview} />
        </div>
      )}

      {/* Schede visuali delle sedi (sempre ordinate e pronte sotto la mappa, o in cima in modalità Schede) */}
      <section aria-labelledby="dashboard-sites" className="mb-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="dashboard-sites" className="text-base font-semibold">
              Sedi
            </h2>
            <Segmented
              label="Server da mostrare"
              value={filter}
              onChange={setFilter}
              options={[
                ['all', `Tutti (${servers.length})`],
                ['problems', `Con problemi (${withProblems.length})`],
              ]}
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn-ghost py-1.5 text-xs"
              onClick={() => setAddTarget({ mode: 'site' })}
            >
              <MapPin className="h-3.5 w-3.5" /> Nuova sede
            </button>
            <Link to="/settings" className="text-xs font-medium text-muted hover:text-accent-text">
              Gestisci tutte →
            </Link>
          </div>
        </div>

        {groups.length ? (
          <div className="space-y-6">
            {groups.map((g) => (
              <div key={g.name}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="grid h-6 w-6 place-items-center rounded-lg border border-line bg-surface-2 text-accent-text">
                      <MapPin className="h-3.5 w-3.5" />
                    </span>
                    <h3 className="font-semibold">{g.name}</h3>
                    <StatusBadge status={g.status} />
                    <span className="text-xs text-muted">{g.servers.length} server</span>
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
          <Panel>
            <Empty icon={Server} title="Nessun server con problemi">
              Tutte le sedi collegate funzionano correttamente.
            </Empty>
          </Panel>
        )}
      </section>

      {/* Dettaglio compatto delle sedi con problemi e storage in riempimento */}
      <ProblemServers servers={servers} />
      <FillingUp servers={servers} />

      {addTarget && (
        <QuickAddModal
          initialMode={addTarget.mode}
          initialSite={addTarget.site}
          onClose={() => setAddTarget(null)}
        />
      )}
    </>
  );
}
