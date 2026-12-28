import { Link } from 'react-router-dom';
import { Server, Database, ArrowUpRight, CircleAlert } from 'lucide-react';
import { StatusBadge, Bar, RingGauge, TypeBadge, MaintenanceBadge, tone } from '../../components/ui.jsx';
import { diskStatus, hwDriveStatus, poolStatus } from '../../../../shared/health.js';
import { bytes, pct, ago } from '../../format.js';

export function ServerCard({ s, thresholds }) {
  const st = s.status;
  const onlineNodes = s.nodes.filter((n) => n.online).length;
  const failed0 = s.disks.filter((d) => diskStatus(d, thresholds) === 'critical').length;
  const warn0 = s.disks.filter((d) => diskStatus(d, thresholds) === 'warning').length;
  const hwArrays = (s.hwraid || []).flatMap((h) => h.arrays);
  const hwDrives = (s.hwraid || []).flatMap((h) => h.drives);
  const hwDrivesBad = hwDrives.filter((d) => hwDriveStatus(d, thresholds) === 'critical').length;
  const hwDrivesWarn = hwDrives.filter((d) => hwDriveStatus(d, thresholds) === 'warning').length;
  const raidTotal = s.pools.length + hwArrays.length;
  const failed = failed0 + hwDrivesBad;
  const diskWarn = warn0 + hwDrivesWarn;
  const diskTotal = s.disks.length + hwDrives.length;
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
          <h4 className="truncate font-semibold" title={s.name}>
            {s.name}
          </h4>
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
              value={
                failed
                  ? plural(failed, 'guasto', 'guasti')
                  : diskWarn
                    ? plural(diskWarn, 'avviso', 'avvisi')
                    : `${diskTotal} OK`
              }
              status={failed ? 'critical' : diskWarn ? 'warning' : 'ok'}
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
            {(avgCpu !== null || memPct !== null) && (
              <div className="grid grid-cols-2 gap-2">
                {avgCpu !== null && (
                  <div className="flex items-center justify-between rounded-xl border border-line bg-surface-2/50 px-3 py-2">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-faint">CPU</div>
                      <div className="text-xs font-semibold tabular-nums">{avgCpu.toFixed(0)}%</div>
                    </div>
                    <RingGauge value={avgCpu} size={32} stroke={3} warn={80} crit={95} showLabel={false} />
                  </div>
                )}
                {memPct !== null && (
                  <div className="flex items-center justify-between rounded-xl border border-line bg-surface-2/50 px-3 py-2">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-faint">RAM</div>
                      <div className="text-xs font-semibold tabular-nums">{memPct.toFixed(0)}%</div>
                    </div>
                    <RingGauge value={memPct} size={32} stroke={3} warn={85} crit={95} showLabel={false} />
                  </div>
                )}
              </div>
            )}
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

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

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

/** @param {{ label: string, value: number, hint?: string }} props */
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
