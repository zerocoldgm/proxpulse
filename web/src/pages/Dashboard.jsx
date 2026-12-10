import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Server,
  Cpu,
  HardDrive,
  Database,
  Boxes,
  ArrowUpRight,
  Plus,
  ShieldAlert,
  CircleAlert,
  TrendingUp,
  MapPin,
} from 'lucide-react';
import { useData } from '../data.jsx';
import {
  Card,
  CardHeader,
  Stat,
  StatusBadge,
  StatusDot,
  Bar,
  TypeBadge,
  Empty,
  PageHeader,
  MaintenanceBadge,
  tone,
} from '../components/ui.jsx';
import { diskStatus, poolStatus } from '../components/health.jsx';
import { ProblemServers, hasProblems } from '../components/ProblemServers.jsx';
import { bytes, pct, ago, STATUS_LABEL } from '../format.js';
import { groupBySite } from '../sites.js';
import { fullName } from '../../../shared/servers.js';

function ServerCard({ s, thresholds }) {
  const st = s.status;
  const onlineNodes = s.nodes.filter((n) => n.online).length;
  const failed0 = s.disks.filter((d) => diskStatus(d, thresholds) === 'critical').length;
  const hwArrays = (s.hwraid || []).flatMap((h) => h.arrays);
  const hwDrivesBad = (s.hwraid || []).flatMap((h) => h.drives).filter((d) => d.health === 'critical').length;
  const raidTotal = s.pools.length + hwArrays.length;
  const failed = failed0 + hwDrivesBad;
  const diskTotal = s.disks.length + (s.hwraid || []).reduce((n, h) => n + h.drives.length, 0);
  const critPools =
    s.pools.filter((p) => poolStatus(p) === 'critical').length +
    hwArrays.filter((a) => a.health === 'critical').length;
  const warnPools =
    s.pools.filter((p) => poolStatus(p) === 'warning').length +
    hwArrays.filter((a) => a.health === 'warning').length;
  const cpu = s.nodes.filter((n) => n.online && n.cpu !== null);
  const avgCpu = cpu.length ? (cpu.reduce((a, n) => a + n.cpu, 0) / cpu.length) * 100 : null;
  const mem = s.nodes.filter((n) => n.online && n.maxmem);
  const memPct = mem.length
    ? pct(
        mem.reduce((a, n) => a + (n.mem || 0), 0),
        mem.reduce((a, n) => a + n.maxmem, 0),
      )
    : null;
  const topStorages = [...(s.storages || [])]
    .sort((a, b) => pct(b.used, b.total) - pct(a.used, a.total))
    .slice(0, 2);
  const mainIssue =
    s.issues?.find((i) => i.severity === 'critical' || i.severity === 'offline') ||
    s.issues?.find((i) => i.severity === 'warning');

  return (
    <Link
      to={`/servers/${s.id}`}
      className="card group relative flex flex-col overflow-hidden transition hover:-translate-y-0.5 hover:border-line-strong"
    >
      <div className={`absolute inset-x-0 top-0 h-0.5 ${tone(st).bg} ${st === 'ok' ? 'opacity-50' : ''}`} />
      <div className="flex items-start gap-3 p-5 pb-4">
        <span
          className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 ${tone(st).text}`}
        >
          {s.type === 'pbs' ? <Database className="h-5 w-5" /> : <Server className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold" title={s.name}>
            {s.name}
          </h3>
          <div className="mt-0.5 flex items-center gap-2">
            <TypeBadge type={s.type} />
            <p className="truncate font-mono text-xs text-muted">
              {[s.mode === 'agent' ? 'agent' : `${s.host}:${s.port}`, s.version].filter(Boolean).join(' · ')}
            </p>
          </div>
          {s.maintenanceUntil && (
            <div className="mt-2">
              <MaintenanceBadge untilIso={s.maintenanceUntil} />
            </div>
          )}
        </div>
        <StatusBadge status={st} />
      </div>

      {s.reachable ? (
        <div className="flex flex-1 flex-col gap-4 px-5 pb-5">
          <div className="grid grid-cols-3 gap-2 text-center">
            <Mini
              label="Nodi"
              value={`${onlineNodes}/${s.nodes.length}`}
              status={onlineNodes < s.nodes.length ? 'critical' : 'ok'}
            />
            <Mini
              label="Dischi"
              value={failed ? plural(failed, 'guasto', 'guasti') : `${diskTotal} OK`}
              status={failed ? 'critical' : 'ok'}
            />
            <Mini
              label="RAID"
              value={
                !raidTotal
                  ? '—'
                  : critPools
                    ? plural(critPools, 'degradato', 'degradati')
                    : warnPools
                      ? plural(warnPools, 'con avvisi', 'con avvisi')
                      : `${raidTotal} OK`
              }
              status={critPools ? 'critical' : warnPools ? 'warning' : 'ok'}
            />
          </div>
          <div className="space-y-2.5">
            {avgCpu !== null && <Meter label="CPU" value={avgCpu} />}
            {memPct !== null && <Meter label="RAM" value={memPct} />}
            {topStorages.map((x) => (
              <Meter
                key={x.node + x.name}
                label={x.name}
                value={pct(x.used, x.total)}
                hint={`${bytes(x.used)} / ${bytes(x.total)}`}
              />
            ))}
          </div>
          {mainIssue && (
            <p
              className={`mt-auto flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${tone(mainIssue.severity).soft}`}
            >
              <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
              <span className="line-clamp-2">{mainIssue.message}</span>
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-1 flex-col justify-end gap-2 px-5 pb-5">
          <p
            className={`rounded-lg border px-3 py-2 text-xs ${s.pending || s.awaitingAgent ? tone('pending').soft : tone('offline').soft}`}
          >
            {s.pending ? 'Verifica in corso…' : s.error || 'Server non raggiungibile'}
          </p>
        </div>
      )}
      <div className="flex items-center justify-between border-t border-line px-5 py-2.5 text-[11px] text-faint">
        <span>
          {s.mode === 'agent'
            ? s.lastReportAt
              ? `dati ricevuti ${ago(s.lastReportAt)}`
              : 'agent non ancora collegato'
            : `${s.latencyMs != null ? `${s.latencyMs} ms · ` : ''}controllato ${ago(s.lastCheck)}`}
        </span>
        <ArrowUpRight className="h-3.5 w-3.5 transition group-hover:text-accent" />
      </div>
    </Link>
  );
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Storage e pool che al ritmo attuale si riempiranno entro 30 giorni, da tutte le sedi. */
function FillingUp({ servers }) {
  const items = servers
    .flatMap((s) => (s.forecasts || []).map((f) => ({ ...f, server: s })))
    .filter((f) => f.daysToFull <= 30)
    .sort((a, b) => a.daysToFull - b.daysToFull);
  if (!items.length) return null;
  return (
    <Card className="mb-6 overflow-hidden">
      <CardHeader
        icon={TrendingUp}
        title="Spazio in esaurimento"
        subtitle="Al ritmo degli ultimi 14 giorni, entro 30 giorni"
      />
      <ul className="grid lg:grid-cols-2">
        {items.slice(0, 8).map((f, i) => (
          <li
            key={f.server.id + f.key}
            className={`border-line/70 ${i ? 'border-t' : ''} ${i === 1 ? 'lg:border-t-0' : ''} lg:odd:border-r`}
          >
            <Link to={`/servers/${f.server.id}`} className="block px-5 py-3 hover:bg-surface-2/60">
              <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">
                  {f.label} <span className="text-xs text-muted">· {fullName(f.server)}</span>
                </span>
                <span className={`shrink-0 text-xs ${f.daysToFull <= 14 ? 'text-warn' : 'text-muted'}`}>
                  pieno tra ~{f.daysToFull} giorni
                </span>
              </div>
              <Bar value={f.pct} />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Mini({ label, value, status }) {
  const bad = status && status !== 'ok';
  return (
    <div className={`rounded-lg border px-2 py-2 ${bad ? tone(status).soft : 'border-line bg-surface-2/60'}`}>
      <div className={`truncate text-sm font-semibold tabular-nums ${bad ? tone(status).text : ''}`}>
        {value}
      </div>
      <div className="text-[10px] uppercase tracking-wider text-faint">{label}</div>
    </div>
  );
}

function Meter({ label, value, hint }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs">
        <span className="truncate text-muted">{label}</span>
        <span className="tabular-nums text-muted">
          {hint ? <span className="mr-2 text-faint">{hint}</span> : null}
          {value.toFixed(0)}%
        </span>
      </div>
      <Bar value={value} />
    </div>
  );
}

const FILTER_KEY = 'pp.dashboard.filter';

/** Filtro della griglia dei server, ricordato nel browser. */
function useSitesFilter() {
  const [value, setValue] = useState(() =>
    localStorage.getItem(FILTER_KEY) === 'problems' ? 'problems' : 'all',
  );
  const set = (v) => {
    localStorage.setItem(FILTER_KEY, v);
    setValue(v);
  };
  return [value, set];
}

function FilterTabs({ value, onChange, total, problems }) {
  const tab = (id, label) => (
    <button
      type="button"
      onClick={() => onChange(id)}
      aria-pressed={value === id}
      className={`rounded-md px-2.5 py-1 text-xs transition ${
        value === id ? 'bg-surface-3 font-medium text-fg' : 'text-muted hover:text-fg'
      }`}
    >
      {label}
    </button>
  );
  return (
    <div className="flex rounded-lg border border-line bg-surface p-0.5">
      {tab('all', `Tutti (${total})`)}
      {tab('problems', `Con problemi (${problems})`)}
    </div>
  );
}

export default function Dashboard() {
  const { overview, error } = useData();
  const nav = useNavigate();
  const [filter, setFilter] = useSitesFilter();
  if (!overview) return <p className="text-sm text-muted">{error || 'Caricamento…'}</p>;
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
        <PageHeader title="Panoramica" subtitle="Stato complessivo dell'infrastruttura" />
        <Card>
          <Empty icon={Server} title="Nessun server collegato">
            Aggiungi il primo server di una sede: basta un comando sui nodi Proxmox VE o Backup Server.
            <div className="mt-5">
              <Link to="/settings" className="btn-primary">
                <Plus className="h-4 w-4" /> Aggiungi server
              </Link>
            </div>
          </Empty>
        </Card>
      </>
    );

  return (
    <>
      <PageHeader
        title="Panoramica"
        subtitle="Stato complessivo dell'infrastruttura Proxmox"
        right={
          <div className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-sm">
            <StatusDot status={overall} />
            <span className="text-muted">Infrastruttura:</span>
            <span className={`font-medium ${tone(overall).text}`}>{STATUS_LABEL[overall]}</span>
          </div>
        }
      />

      {critical.length > 0 && (
        <button
          onClick={() => nav('/alerts')}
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
        </button>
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
              : summary.disks.worn
                ? `${summary.disks.worn} SSD usurati`
                : 'SMART OK'
          }
          status={summary.disks.failed ? 'critical' : summary.disks.worn ? 'warning' : 'ok'}
          onClick={() => nav('/disks')}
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
          onClick={() => nav('/disks')}
        />
        <Stat
          icon={Boxes}
          label="VM / Container"
          value={`${summary.guests.vmRunning + summary.guests.ctRunning}`}
          sub={`${summary.guests.vmRunning}/${summary.guests.vmTotal} VM · ${summary.guests.ctRunning}/${summary.guests.ctTotal} CT attivi`}
        />
      </div>

      <ProblemServers servers={servers} />
      <FillingUp servers={servers} />

      <section aria-labelledby="dashboard-sites">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 id="dashboard-sites" className="text-sm font-semibold">
              Sedi
            </h2>
            <FilterTabs
              value={filter}
              onChange={setFilter}
              total={servers.length}
              problems={withProblems.length}
            />
          </div>
          <Link to="/settings" className="text-xs text-muted hover:text-accent">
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
          <Card>
            <Empty icon={Server} title="Nessun server con problemi">
              Tutte le sedi collegate funzionano correttamente.
            </Empty>
          </Card>
        )}
      </section>
    </>
  );
}
