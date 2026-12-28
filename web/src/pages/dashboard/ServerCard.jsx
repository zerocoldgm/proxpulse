import { Link } from 'react-router-dom';
import { Server, Database, ArrowUpRight, CircleAlert, HardDrive, Layers } from 'lucide-react';
import { StatusBadge, Bar, RingGauge, TypeBadge, MaintenanceBadge, tone } from '../../components/ui.jsx';
import { diskStatus, hwDriveStatus, poolStatus } from '../../../../shared/health.js';
import { bytes, pct, ago } from '../../format.js';

/** Raccoglie i LED dei dischi fisici del server (SMART + controller RAID senza duplicati di seriale). */
function diskLedsOf(s, thresholds) {
  /** @type {{ key: string, status: string, tip: string }[]} */
  const leds = [];
  const hwSerials = new Set();

  for (const h of s.hwraid || []) {
    for (const d of h.drives || []) {
      if (d.serial) hwSerials.add(d.serial);
      const st = hwDriveStatus(d, thresholds);
      leds.push({
        key: `hw:${h.node}:${d.controller}:${d.slot}`,
        status: st,
        tip: `${h.node} · Slot ${d.slot} · ${d.model || 'RAID'} · ${d.state || st}${typeof d.tempC === 'number' ? ` · ${d.tempC}°C` : ''}`,
      });
    }
  }

  for (const d of s.disks || []) {
    if (d.serial && hwSerials.has(d.serial)) continue;
    const st = diskStatus(d, thresholds);
    const dev = d.devpath.replace(/^\/dev\//, '');
    leds.push({
      key: `pve:${d.node}:${d.devpath}`,
      status: st,
      tip: `${d.node} · ${dev} · ${d.model || 'Disco'} · ${d.health || st}${typeof d.temp === 'number' ? ` · ${d.temp}°C` : ''}`,
    });
  }

  // Ordina mettendo prima eventuali dischi critici/warning così saltano subito all'occhio
  const rank = { critical: 0, warning: 1, pending: 2, ok: 3 };
  return leds.sort((a, b) => (rank[a.status] ?? 2) - (rank[b.status] ?? 2));
}

/** @param {{ s: any, thresholds: any, headingLevel?: 'h3' | 'h4' }} props */
export function ServerCard({ s, thresholds, headingLevel = 'h4' }) {
  const st = s.status;
  const onlineNodes = s.nodes.filter((n) => n.online).length;
  const leds = diskLedsOf(s, thresholds);
  const failed = leds.filter((l) => l.status === 'critical').length;
  const diskWarn = leds.filter((l) => l.status === 'warning').length;
  const diskTotal = leds.length;

  const hwArrays = (s.hwraid || []).flatMap((h) => h.arrays);
  const raidTotal = s.pools.length + hwArrays.length;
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
  const topStorage = [...(s.storages || [])].sort((a, b) => pct(b.used, b.total) - pct(a.used, a.total))[0];
  const mainIssue =
    s.issues?.find((i) => i.severity === 'critical' || i.severity === 'offline') ||
    s.issues?.find((i) => i.severity === 'warning');

  const raidStatus = critPools ? 'critical' : warnPools ? 'warning' : 'ok';
  const diskSt = failed ? 'critical' : diskWarn ? 'warning' : 'ok';

  return (
    <Link
      to={`/servers/${s.id}`}
      className="card group relative flex flex-col overflow-hidden transition hover:-translate-y-0.5 hover:border-line-strong"
    >
      <div className={`absolute inset-x-0 top-0 h-1 ${tone(st).bg} ${st === 'ok' ? 'opacity-65' : ''}`} />
      <div className="flex items-start gap-3 p-5 pb-4">
        <span
          className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 ${tone(st).text}`}
        >
          {s.type === 'pbs' ? <Database className="h-5 w-5" /> : <Server className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          {headingLevel === 'h3' ? (
            <h3 className="truncate font-semibold" title={s.name}>
              {s.name}
            </h3>
          ) : (
            <h4 className="truncate font-semibold" title={s.name}>
              {s.name}
            </h4>
          )}
          <div className="mt-1 flex items-center gap-2">
            <TypeBadge type={s.type} />
            <span className="truncate font-mono text-[11px] text-muted">
              {s.nodes.length > 1
                ? `${onlineNodes}/${s.nodes.length} nodi`
                : s.version || (s.mode === 'agent' ? 'agent' : s.host)}
            </span>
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
        <div className="flex flex-1 flex-col gap-3.5 px-5 pb-5">
          {/* Striscia LED visuale dei dischi + stato RAID immediato */}
          <div className="rounded-xl border border-line bg-surface-2/60 p-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-fg">
                <HardDrive className={`h-3.5 w-3.5 ${tone(diskSt).text}`} />
                {failed
                  ? plural(failed, 'disco guasto', 'dischi guasti')
                  : diskWarn
                    ? plural(diskWarn, 'disco con avviso', 'dischi con avvisi')
                    : diskTotal
                      ? `${diskTotal} dischi OK`
                      : 'Nessun disco'}
              </span>
              {raidTotal > 0 && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${tone(raidStatus).soft}`}
                >
                  <Layers className="h-2.5 w-2.5" />
                  {critPools
                    ? `${critPools} RAID degradato`
                    : warnPools
                      ? `${warnPools} RAID avviso`
                      : `${raidTotal} RAID OK`}
                </span>
              )}
            </div>

            {/* Mini LED per ogni disco fisico (verde / ambra / rosso pulsante) */}
            {leds.length > 0 && (
              <div className="flex flex-wrap gap-1" aria-hidden="true">
                {leds.slice(0, 18).map((l) => (
                  <span
                    key={l.key}
                    title={l.tip}
                    className={`h-2.5 min-w-[12px] flex-1 rounded-[3px] transition ${
                      l.status === 'critical'
                        ? 'bg-crit shadow-[0_0_8px_rgb(242_84_73/0.8)]'
                        : l.status === 'warning'
                          ? 'bg-warn shadow-[0_0_6px_rgb(245_158_11/0.6)]'
                          : l.status === 'ok'
                            ? 'bg-ok/80'
                            : 'bg-surface-3'
                    }`}
                  />
                ))}
                {leds.length > 18 && (
                  <span className="font-mono text-[10px] text-faint">+{leds.length - 18}</span>
                )}
              </div>
            )}
          </div>

          {/* Anelli CPU / RAM + barra storage principale */}
          {(avgCpu !== null || memPct !== null) && (
            <div className="grid grid-cols-2 gap-2.5">
              {avgCpu !== null && (
                <div className="flex items-center justify-between rounded-xl border border-line bg-surface-2/40 px-3 py-2">
                  <div>
                    <div className="text-[10px] font-medium uppercase tracking-wider text-faint">CPU</div>
                    <div className="text-sm font-semibold tabular-nums">{avgCpu.toFixed(0)}%</div>
                  </div>
                  <RingGauge value={avgCpu} size={34} stroke={3} warn={80} crit={95} showLabel={false} />
                </div>
              )}
              {memPct !== null && (
                <div className="flex items-center justify-between rounded-xl border border-line bg-surface-2/40 px-3 py-2">
                  <div>
                    <div className="text-[10px] font-medium uppercase tracking-wider text-faint">RAM</div>
                    <div className="text-sm font-semibold tabular-nums">{memPct.toFixed(0)}%</div>
                  </div>
                  <RingGauge value={memPct} size={34} stroke={3} warn={85} crit={95} showLabel={false} />
                </div>
              )}
            </div>
          )}

          {topStorage && (
            <div>
              <div className="mb-1 flex justify-between text-[11px]">
                <span className="truncate text-muted">{topStorage.name}</span>
                <span className="tabular-nums text-muted">
                  <span className="mr-1.5 text-faint">
                    {bytes(topStorage.used)} / {bytes(topStorage.total)}
                  </span>
                  {pct(topStorage.used, topStorage.total).toFixed(0)}%
                </span>
              </div>
              <Bar value={pct(topStorage.used, topStorage.total)} />
            </div>
          )}

          {mainIssue && (
            <p
              className={`mt-auto flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${tone(mainIssue.severity).soft}`}
            >
              <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
              <span className="line-clamp-2">{mainIssue.message}</span>
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-1 flex-col justify-end gap-2 px-5 pb-5">
          <p
            className={`rounded-xl border px-3 py-2.5 text-xs ${s.pending || s.awaitingAgent ? tone('pending').soft : tone('offline').soft}`}
          >
            {s.pending ? 'Verifica in corso…' : s.error || 'Server non raggiungibile'}
          </p>
        </div>
      )}

      <div className="flex items-center justify-between border-t border-line px-5 py-2.5 text-[11px] text-faint">
        <span>
          {s.mode === 'agent'
            ? s.lastReportAt
              ? `aggiornato ${ago(s.lastReportAt)}`
              : 'in attesa dell’agent'
            : `${s.latencyMs != null ? `${s.latencyMs} ms · ` : ''}${ago(s.lastCheck)}`}
        </span>
        <span className="inline-flex items-center gap-1 font-medium text-muted transition group-hover:text-accent-text">
          Dettagli <ArrowUpRight className="h-3.5 w-3.5" />
        </span>
      </div>
    </Link>
  );
}

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
