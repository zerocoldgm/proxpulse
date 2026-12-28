import { useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  ArrowUpRight,
  BatteryCharging,
  CircleAlert,
  CircleCheck,
  Clock,
  Cpu,
  Database,
  FileKey2,
  HardDrive,
  Info,
  LifeBuoy,
  Network,
  Package,
  PowerOff,
  Server,
  ChevronRight,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { ScrollX, StatusBadge, StatusDot, Bar, tone } from './ui.jsx';
import { IssueRunbookModal } from './IssueRunbookModal.jsx';
import { bytes, pct, CATEGORY_LABEL, STATUS_LABEL, ago } from '../format.js';
import { deviceStatus, diskStatus, nonZero, poolStatus } from '../../../shared/health.js';

const TYPE_LABEL = { nvme: 'NVMe', ssd: 'SSD', hdd: 'HDD', usb: 'USB', unknown: '—' };

function smartCounters(d) {
  const out = [];
  if (d.reallocated > 0) out.push(`riallocati: ${d.reallocated}`);
  if (d.pending > 0) out.push(`pendenti: ${d.pending}`);
  if (d.uncorrectable > 0) out.push(`non corr.: ${d.uncorrectable}`);
  if (d.mediaErrors > 0) out.push(`media: ${d.mediaErrors}`);
  return out.join(' · ');
}

function tempTone(temp, thresholds) {
  if (temp >= (thresholds?.diskTempCrit ?? 65)) return 'text-crit font-semibold';
  if (temp >= (thresholds?.diskTempWarn ?? 55)) return 'text-warn font-semibold';
  return 'text-muted';
}

/** @param {{ disks: any[], thresholds: any, showServer?: boolean }} props */
export function DiskTable({ disks, thresholds, showServer }) {
  if (!disks.length)
    return <p className="px-5 py-8 text-center text-sm text-muted">Nessun disco rilevato.</p>;
  return (
    <ScrollX label="Dischi">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-faint">
            <th className="px-5 py-2.5 font-medium">Stato</th>
            {showServer && <th className="px-3 py-2.5 font-medium">Server</th>}
            <th className="px-3 py-2.5 font-medium">Nodo</th>
            <th className="px-3 py-2.5 font-medium">Dispositivo</th>
            <th className="px-3 py-2.5 font-medium">Modello / Seriale</th>
            <th className="px-3 py-2.5 font-medium">Tipo</th>
            <th className="px-3 py-2.5 text-right font-medium">Capacità</th>
            <th className="px-3 py-2.5 font-medium">SMART</th>
            <th className="px-3 py-2.5 text-right font-medium">Temp.</th>
            <th className="px-3 py-2.5 font-medium">Usura</th>
            <th className="px-5 py-2.5 font-medium">Utilizzo</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/70">
          {disks.map((d, i) => {
            const st = diskStatus(d, thresholds);
            const worn = d.wearout !== null ? 100 - d.wearout : null;
            const smartNotes = smartCounters(d);
            return (
              <tr
                key={`${d.serverId || ''}${d.node}${d.devpath}${i}`}
                className={`transition hover:bg-surface-2/60 ${st === 'critical' ? 'bg-crit/[0.04]' : ''}`}
              >
                <td className="px-5 py-2.5">
                  <StatusDot status={st} label={STATUS_LABEL[st]} />
                </td>
                {showServer && (
                  <td className="px-3 py-2.5">
                    <Link to={`/servers/${d.serverId}`} className="text-fg hover:text-accent">
                      {d.serverName}
                    </Link>
                  </td>
                )}
                <td className="px-3 py-2.5 text-muted">{d.node}</td>
                <td className="px-3 py-2.5 font-mono text-xs">{d.devpath}</td>
                <td className="px-3 py-2.5">
                  <div className="max-w-[260px] truncate">
                    {[d.vendor, d.model].filter(Boolean).join(' ') || '—'}
                  </div>
                  <div className="font-mono text-[11px] text-faint">{d.serial || '—'}</div>
                </td>
                <td className="px-3 py-2.5 text-muted">{TYPE_LABEL[d.type] || d.type}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{bytes(d.size)}</td>
                <td className="px-3 py-2.5">
                  {d.health === 'FAILED' ? (
                    <StatusBadge status="critical" label="GUASTO" />
                  ) : d.health === 'PASSED' ? (
                    <StatusBadge status="ok" label="OK" />
                  ) : (
                    <StatusBadge status="pending" label={d.rawHealth || 'N/D'} />
                  )}
                  {smartNotes && <div className="mt-1 text-[11px] text-warn">{smartNotes}</div>}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums text-xs">
                  {typeof d.temp === 'number' ? (
                    <span className={tempTone(d.temp, thresholds)}>{d.temp}°C</span>
                  ) : (
                    <span className="text-faint">—</span>
                  )}
                </td>
                <td className="px-3 py-2.5">
                  {worn === null ? (
                    <span className="text-faint">—</span>
                  ) : (
                    <div className="flex w-28 items-center gap-2">
                      <Bar
                        value={worn}
                        warn={100 - (thresholds?.wearoutWarn ?? 20)}
                        crit={100 - (thresholds?.wearoutCrit ?? 5)}
                      />
                      <span className="w-9 text-right text-xs tabular-nums text-muted">{worn}%</span>
                    </div>
                  )}
                </td>
                <td className="px-5 py-2.5 text-xs text-muted">{d.used || '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollX>
  );
}

function VdevRow({ dev, depth }) {
  const state = String(dev.state || '').toUpperCase();
  const st = deviceStatus(dev);
  return (
    <>
      <tr className={st === 'critical' ? 'bg-crit/[0.06]' : ''}>
        <td className="py-1.5 pl-4 pr-2">
          <div className="flex items-center gap-2" style={{ paddingLeft: depth * 18 }}>
            {dev.leaf ? (
              <HardDrive className="h-3.5 w-3.5 shrink-0 text-faint" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 rotate-90 text-faint" />
            )}
            <span
              className={`min-w-0 truncate font-mono text-xs ${dev.leaf ? '' : 'font-semibold'}`}
              title={dev.name}
            >
              {dev.name}
            </span>
          </div>
        </td>
        <td className="px-2 py-1.5">{state ? <StatusBadge status={st} label={state} /> : null}</td>
        <td
          className={`px-2 py-1.5 text-right font-mono text-xs tabular-nums ${nonZero(dev.read) ? 'text-warn' : 'text-faint'}`}
        >
          {dev.read}
        </td>
        <td
          className={`px-2 py-1.5 text-right font-mono text-xs tabular-nums ${nonZero(dev.write) ? 'text-warn' : 'text-faint'}`}
        >
          {dev.write}
        </td>
        <td
          className={`px-2 py-1.5 pr-4 text-right font-mono text-xs tabular-nums ${nonZero(dev.cksum) ? 'text-warn' : 'text-faint'}`}
        >
          {dev.cksum}
        </td>
      </tr>
      {dev.msg && (
        <tr>
          <td colSpan={5} className="pb-1.5 pl-4 text-xs text-crit" style={{ paddingLeft: depth * 18 + 38 }}>
            {dev.msg}
          </td>
        </tr>
      )}
      {dev.children?.map((c, i) => (
        <VdevRow key={c.name + i} dev={c} depth={depth + 1} />
      ))}
    </>
  );
}

/** @param {{ pool: any, serverName?: string, serverId?: string }} props */
export function PoolCard({ pool, serverName, serverId }) {
  const st = poolStatus(pool);
  const used = pct(pool.alloc, pool.size);
  return (
    <div
      className={`overflow-hidden rounded-xl border bg-surface-2/40 ${st === 'critical' ? 'border-crit/40' : st === 'warning' ? 'border-warn/30' : 'border-line'}`}
    >
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <Database className={`h-4 w-4 ${tone(st).text}`} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-semibold">{pool.name}</span>
            <StatusBadge status={st} label={pool.health} />
          </div>
          <div className="text-xs text-muted">
            {serverName && (
              <>
                <Link to={`/servers/${serverId}`} className="hover:text-accent">
                  {serverName}
                </Link>{' '}
                ·{' '}
              </>
            )}
            nodo {pool.node}
            {pool.frag !== null && <> · frammentazione {pool.frag}%</>}
          </div>
        </div>
        <div className="w-full sm:w-56">
          <div className="mb-1 flex justify-between text-xs text-muted">
            <span>
              {bytes(pool.alloc)} / {bytes(pool.size)}
            </span>
            <span className="tabular-nums">{used.toFixed(0)}%</span>
          </div>
          <Bar value={used} />
        </div>
      </div>
      {(pool.status || pool.action) && st !== 'ok' && (
        <div className="mx-4 mb-3 space-y-1 rounded-lg border border-crit/25 bg-crit/[0.07] px-3 py-2 text-xs">
          {pool.status && (
            <p className="text-fg/90">
              <span className="font-semibold text-crit">Stato: </span>
              {pool.status}
            </p>
          )}
          {pool.action && (
            <p className="text-fg/90">
              <span className="font-semibold text-crit">Azione: </span>
              {pool.action}
            </p>
          )}
        </div>
      )}
      {pool.devices?.length > 0 && (
        <ScrollX label={`Dischi del pool ${pool.name}`} className="border-t border-line">
          <table className="w-full min-w-[560px] table-fixed">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-faint">
                <th className="w-[55%] py-2 pl-4 pr-2 font-medium">Dispositivo</th>
                <th className="w-[15%] px-2 py-2 font-medium">Stato</th>
                <th className="px-2 py-2 text-right font-medium">Read</th>
                <th className="px-2 py-2 text-right font-medium">Write</th>
                <th className="px-2 py-2 pr-4 text-right font-medium">Cksum</th>
              </tr>
            </thead>
            <tbody>
              {pool.devices.map((d, i) => (
                <VdevRow key={d.name + i} dev={d} depth={0} />
              ))}
            </tbody>
          </table>
        </ScrollX>
      )}
      {(pool.scan || pool.errors) && (
        <div className="space-y-0.5 border-t border-line px-4 py-2 text-[11px] text-muted">
          {pool.scan && <p>Scan: {pool.scan}</p>}
          {pool.errors && <p>Errori: {pool.errors}</p>}
        </div>
      )}
    </div>
  );
}

export const SEV_ICON = {
  critical: CircleAlert,
  warning: AlertTriangle,
  offline: PowerOff,
  info: Info,
  ok: CircleCheck,
};

const CAT_ICON = {
  disk: HardDrive,
  raid: Database,
  storage: HardDrive,
  backup: ArchiveRestore,
  network: Network,
  cert: FileKey2,
  ups: BatteryCharging,
  server: Server,
  node: Cpu,
  updates: Package,
};

const SEV_BORDER = {
  critical: 'border-l-crit bg-surface-2/55 hover:bg-surface-2/90',
  offline: 'border-l-off bg-surface-2/55 hover:bg-surface-2/90',
  warning: 'border-l-warn bg-surface-2/45 hover:bg-surface-2/85',
  info: 'border-l-info bg-surface-2/30 hover:bg-surface-2/70',
};

/** @param {{ issues: any[], showServer?: boolean, onAck?: (issue: any) => void, onSilence?: (issue: any) => void, silencingId?: string | null, empty?: string }} props */
export function IssueList({
  issues,
  showServer = true,
  onAck,
  onSilence,
  silencingId = null,
  empty = 'Nessun problema rilevato. Tutto funziona correttamente.',
}) {
  const [guideIssue, setGuideIssue] = useState(/** @type {any | null} */ (null));

  if (!issues.length)
    return (
      <div className="flex items-center gap-3 px-5 py-8 text-sm text-muted">
        <span className="grid h-9 w-9 place-items-center rounded-xl border border-ok/35 bg-ok/15 text-ok">
          <CircleCheck className="h-5 w-5" />
        </span>
        <span>{empty}</span>
      </div>
    );
  return (
    <>
      <ul className="space-y-2.5 p-3 sm:p-4">
        {issues.map((i, idx) => {
          const CatIcon = CAT_ICON[i.category] || SEV_ICON[i.severity] || Info;
          const showGuide = i.severity !== 'info';
          const isAcked = Boolean(i.ackedAt);
          const t = tone(i.severity);
          const leftCls = SEV_BORDER[i.severity] || 'border-l-line bg-surface-2/40';
          return (
            <li
              key={(i.key || i.message) + idx}
              className={`min-w-0 overflow-hidden rounded-xl border border-line/70 border-l-[3px] p-3.5 transition-all sm:px-4 sm:py-3.5 ${leftCls}`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span
                    className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line bg-surface ${t.text}`}
                    aria-hidden="true"
                  >
                    <CatIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={i.severity} />
                      <span className="rounded-md bg-surface-3 px-2 py-0.5 text-[11px] font-medium text-muted">
                        {CATEGORY_LABEL[i.category] || i.category}
                      </span>
                      {i.node && (
                        <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted">
                          {i.node}
                        </span>
                      )}
                      {isAcked && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-info/35 bg-info/15 px-2 py-0.5 text-[10px] font-semibold text-info">
                          <UserCheck className="h-3 w-3" /> Preso in carico {ago(i.ackedAt)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 break-words text-sm font-medium leading-snug text-fg">{i.message}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      {showServer && i.server && (
                        <Link
                          to={i.link || `/servers/${i.serverId}`}
                          className="inline-flex items-center gap-1 font-semibold text-accent-text hover:underline"
                        >
                          <span>{i.server}</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </Link>
                      )}
                      {i.firstSeen && (
                        <span className="inline-flex items-center gap-1 text-faint">
                          <Clock className="h-3 w-3" /> aperto da {ago(i.firstSeen)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex max-w-full flex-wrap items-center gap-1.5">
                  {showGuide && (
                    <button
                      type="button"
                      className="btn-ghost border-accent/40 px-2.5 py-1.5 text-xs font-medium text-accent-text hover:bg-accent/15"
                      onClick={() => setGuideIssue(i)}
                      title="Apri la procedura guidata passo-passo 1-2-3 per risolvere questo problema"
                    >
                      <LifeBuoy className="h-3.5 w-3.5" /> Guida 1-2-3
                    </button>
                  )}
                  {onAck && i.key && (
                    <button
                      type="button"
                      className={`shrink-0 px-2.5 py-1.5 text-xs ${
                        isAcked ? 'btn-ghost border-info/35 text-info' : 'btn-ghost'
                      }`}
                      onClick={() => onAck(i)}
                      title={
                        isAcked
                          ? 'Riattiva i promemoria per questo problema'
                          : 'Ferma i promemoria: ci stai già lavorando'
                      }
                    >
                      <UserCheck className="h-3.5 w-3.5" />{' '}
                      {isAcked ? 'Annulla presa in carico' : 'Preso in carico'}
                    </button>
                  )}
                  {onSilence && i.serverId && (
                    <button
                      type="button"
                      disabled={silencingId === i.serverId}
                      className="btn-ghost px-2.5 py-1.5 text-xs"
                      onClick={() => onSilence(i)}
                      title="Metti in manutenzione questo server per 2 ore (sospende le notifiche)"
                    >
                      <Wrench className="h-3.5 w-3.5" />
                      {silencingId === i.serverId ? 'Silenziato…' : 'Silenzia 2h'}
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <IssueRunbookModal
        key={guideIssue ? guideIssue.key || guideIssue.message : 'none'}
        issue={guideIssue}
        onClose={() => setGuideIssue(null)}
      />
    </>
  );
}
