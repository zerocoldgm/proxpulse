import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Server,
  Cpu,
  HardDrive,
  Database,
  Boxes,
  ArrowUpRight,
  Plus,
  ShieldAlert,
  MapPin,
  LayoutDashboard,
  List,
  Network,
} from 'lucide-react';
import { useData } from '../../data.jsx';
import {
  Panel,
  Segmented,
  Stat,
  StatusBadge,
  StatusDot,
  Empty,
  PageHeader,
  ViewSwitch,
  tone,
} from '../../components/ui.jsx';
import { InfraTopology } from '../../components/InfraTopology.jsx';
import { Loading } from '../../useApi.jsx';
import { ProblemServers, hasProblems } from '../../components/ProblemServers.jsx';
import { STATUS_LABEL } from '../../format.js';
import { groupBySite } from '../../sites.js';
import { ServerCard, plural } from './ServerCard.jsx';
import { FillingUp } from './FillingUp.jsx';
import { useSitesFilter } from './SitesFilter.jsx';

export default function Dashboard() {
  const { overview, error } = useData();
  const [filter, setFilter] = useSitesFilter();
  const [view, setView] = useState('list');
  if (!overview) return <Loading error={error} />;
  const { summary, servers, issues, thresholds } = overview;
  const active = issues.filter((i) => i.severity !== 'info');
  const critical = active.filter((i) => i.severity === 'critical' || i.severity === 'offline');
  const withProblems = servers.filter(hasProblems);
  const groups = groupBySite(servers)
    .map((g) => ({ ...g, shown: filter === 'problems' ? g.servers.filter(hasProblems) : g.servers }))
    .filter((g) => g.shown.length);
  const sitesCount = groupBySite(servers).length;

  const overall =
    summary.servers.offline || summary.servers.critical
      ? 'critical'
      : summary.servers.warning
        ? 'warning'
        : 'ok';

  if (!servers.length)
    return (
      <>
        <PageHeader
          icon={LayoutDashboard}
          iconTone="blue"
          title="Panoramica"
          subtitle="Stato complessivo dell'infrastruttura"
        />
        <Panel>
          <Empty icon={Server} title="Nessun server collegato">
            Aggiungi il primo server o collega un'intera sede con un solo comando sui nodi Proxmox VE o Backup
            Server.
            <div className="mt-5">
              <Link to="/settings" className="btn-primary">
                <Plus className="h-4 w-4" /> Aggiungi server
              </Link>
            </div>
          </Empty>
        </Panel>
      </>
    );

  return (
    <>
      <PageHeader
        icon={LayoutDashboard}
        iconTone="blue"
        title="Panoramica"
        subtitle="Stato complessivo dell'infrastruttura Proxmox"
        right={
          <div className="flex flex-wrap items-center gap-3">
            <ViewSwitch
              label="Modalità panoramica"
              value={view}
              onChange={setView}
              options={[
                { id: 'list', label: 'Lista', icon: List },
                { id: 'map', label: 'Mappa', icon: Network },
              ]}
            />
            <div className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-sm">
              <StatusDot status={overall} />
              <span className="text-muted">Infrastruttura:</span>
              <span className={`font-medium ${tone(overall).text}`}>{STATUS_LABEL[overall]}</span>
            </div>
          </div>
        }
      />

      {critical.length > 0 && (
        <Link
          to="/alerts"
          className="mb-6 flex w-full items-center gap-3 rounded-2xl border border-crit/35 bg-gradient-to-r from-crit/15 to-crit/[0.03] px-5 py-3.5 text-left transition hover:border-crit/60"
        >
          <ShieldAlert className="h-5 w-5 shrink-0 text-crit" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-crit">
              {critical.length}{' '}
              {critical.length === 1 ? 'problema critico richiede' : 'problemi critici richiedono'} attenzione
            </p>
            <p className="truncate text-xs text-fg/80">
              {critical[0].server}: {critical[0].message}
            </p>
          </div>
          <ArrowUpRight className="h-4 w-4 text-crit" />
        </Link>
      )}

      <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        <Stat
          icon={Server}
          label="Server online"
          value={`${summary.servers.online}/${summary.servers.total}`}
          sub={
            summary.servers.offline
              ? `${summary.servers.offline} offline`
              : `${sitesCount} ${sitesCount === 1 ? 'sede' : 'sedi'}, tutti raggiungibili`
          }
          status={summary.servers.offline ? 'critical' : 'ok'}
        />
        <Stat
          icon={Cpu}
          label="Nodi attivi"
          value={`${summary.nodes.online}/${summary.nodes.total}`}
          sub={
            summary.nodes.total - summary.nodes.online
              ? plural(summary.nodes.total - summary.nodes.online, 'nodo offline', 'nodi offline')
              : 'Tutti online'
          }
          status={summary.nodes.online < summary.nodes.total ? 'critical' : 'ok'}
        />
        <Stat
          icon={HardDrive}
          label="Dischi"
          value={
            summary.disks.failed
              ? plural(summary.disks.failed, 'guasto', 'guasti')
              : `${summary.disks.ok}/${summary.disks.total}`
          }
          sub={
            summary.disks.failed
              ? `su ${summary.disks.total} dischi totali`
              : summary.disks.warn
                ? plural(summary.disks.warn, 'disco con avvisi', 'dischi con avvisi')
                : summary.disks.worn
                  ? `${summary.disks.worn} SSD usurati`
                  : 'SMART OK'
          }
          status={
            summary.disks.failed ? 'critical' : summary.disks.warn || summary.disks.worn ? 'warning' : 'ok'
          }
          to="/disks"
        />
        <Stat
          icon={Database}
          label="RAID"
          value={
            summary.raid.problems
              ? plural(summary.raid.problems, 'con problemi', 'con problemi')
              : `${summary.raid.ok}/${summary.raid.total}`
          }
          sub={
            summary.raid.problems
              ? `su ${summary.raid.total} array (ZFS + hardware)`
              : summary.raid.total
                ? `${summary.pools.total} ZFS · ${summary.raid.hw} hardware, tutti OK`
                : 'Nessun RAID rilevato'
          }
          status={summary.raid.problems ? 'critical' : 'ok'}
          to="/disks"
        />
        <Stat
          icon={Boxes}
          label="VM / Container"
          value={`${summary.guests.vmRunning + summary.guests.ctRunning}`}
          sub={`${summary.guests.vmRunning}/${summary.guests.vmTotal} VM · ${summary.guests.ctRunning}/${summary.guests.ctTotal} CT attivi`}
        />
      </div>

      {view === 'map' ? (
        <div className="space-y-6">
          <InfraTopology overview={overview} />
          <ProblemServers servers={servers} />
        </div>
      ) : (
        <>
          <ProblemServers servers={servers} />
          <FillingUp servers={servers} />

          <section aria-labelledby="dashboard-sites">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <h2 id="dashboard-sites" className="text-sm font-semibold">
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
              <Link to="/settings" className="text-xs text-muted hover:text-accent-text">
                Gestisci →
              </Link>
            </div>
            {groups.length ? (
              <div className="space-y-6">
                {groups.map((g) => (
                  <div key={g.name}>
                    <div className="mb-2.5 flex items-center gap-2 text-sm">
                      <MapPin className="h-4 w-4 text-muted" />
                      <h3 className="font-semibold">{g.name}</h3>
                      <StatusBadge status={g.status} />
                      <span className="text-xs text-muted">{g.servers.length} server</span>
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
        </>
      )}
    </>
  );
}
