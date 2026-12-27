import { Link } from 'react-router-dom';
import { Cpu, BatteryCharging, AlertTriangle, Layers, HardDrive, Clock } from 'lucide-react';
import { ScrollX, StatusBadge, StatusDot, tone } from './ui.jsx';
import { ago } from '../format.js';
import { hwDriveStatus } from '../../../shared/health.js';

const H = { ok: 'ok', warning: 'warning', critical: 'critical', unknown: 'pending' };
export const hwHealth = (x) => H[x] || 'pending';

/** @param {any} h @param {any} [thresholds] */
export function hwNodeStatus(h, thresholds) {
  const all = [
    ...h.controllers.map((x) => x.health),
    ...h.arrays.map((x) => x.health),
    ...h.drives.map((d) => hwDriveStatus(d, thresholds)),
  ];
  if (all.includes('critical')) return 'critical';
  if (all.includes('warning') || h.stale || h.missingTools.length) return 'warning';
  return 'ok';
}

function driveMeta(d, thresholds) {
  const parts = [];
  if (d.notes) parts.push({ text: d.notes, cls: 'text-warn' });
  if (typeof d.tempC === 'number') {
    const cls =
      d.tempC >= (thresholds?.diskTempCrit ?? 65)
        ? 'text-crit font-semibold'
        : d.tempC >= (thresholds?.diskTempWarn ?? 55)
          ? 'text-warn font-semibold'
          : 'text-faint';
    parts.push({ text: `${d.tempC}°C`, cls });
  } else if (d.temperature) {
    parts.push({ text: d.temperature, cls: 'text-faint' });
  }
  if (typeof d.wearout === 'number') {
    const cls =
      d.wearout <= (thresholds?.wearoutCrit ?? 5)
        ? 'text-crit font-semibold'
        : d.wearout <= (thresholds?.wearoutWarn ?? 20)
          ? 'text-warn font-semibold'
          : 'text-faint';
    parts.push({ text: `SSD ${d.wearout}% residuo`, cls });
  }
  return parts;
}

/** @param {{ h: any, serverName?: string, serverId?: string, thresholds?: any }} props */
export function HwRaidNode({ h, serverName, serverId, thresholds }) {
  const st = hwNodeStatus(h, thresholds);
  const ctrls = h.controllers.filter((c) => c.id !== 'md');
  const empty = !h.controllers.length && !h.missingTools.length;
  return (
    <div
      className={`overflow-hidden rounded-xl border bg-surface-2/40 ${st === 'critical' ? 'border-crit/40' : st === 'warning' ? 'border-warn/30' : 'border-line'}`}
    >
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <Cpu className={`h-4 w-4 ${tone(st).text}`} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">Nodo {h.node}</span>
            <StatusBadge status={st} />
            {h.stale && <StatusBadge status="warning" label="Agent non risponde" />}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
            {serverName && (
              <>
                <Link to={`/servers/${serverId}`} className="hover:text-accent">
                  {serverName}
                </Link>{' '}
                ·
              </>
            )}
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" /> report {ago(h.receivedAt)}
            </span>
            {h.tools.length > 0 && <span className="font-mono">· {h.tools.join(', ')}</span>}
          </div>
        </div>
      </div>

      {empty && (
        <p className="border-t border-line px-4 py-3 text-sm text-muted">
          Nessun controller RAID hardware né RAID mdadm su questo nodo. Se usi ZFS, il suo stato è nella
          sezione “RAID / Pool ZFS”.
        </p>
      )}

      {h.missingTools.map((m) => (
        <div
          key={m.tool}
          className="mx-4 mb-3 flex gap-3 rounded-lg border border-warn/30 bg-warn/[0.07] px-3 py-2.5 text-xs"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
          <div>
            <p className="font-medium text-fg">
              Controller {m.vendor} rilevato, ma manca lo strumento{' '}
              <span className="font-mono">{m.tool}</span>
            </p>
            <p className="mt-0.5 text-muted">{m.description}</p>
            <p className="mt-1 text-fg/80">{m.hint}</p>
          </div>
        </div>
      ))}

      {ctrls.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t border-line px-4 py-3">
          {ctrls.map((c) => (
            <div
              key={c.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-bg/40 px-3 py-2 text-xs"
            >
              <span className="font-semibold text-fg">{c.model}</span>
              <span className="text-faint">{c.vendor}</span>
              {c.serial && <span className="font-mono text-faint">S/N {c.serial}</span>}
              {c.firmware && <span className="font-mono text-faint">FW {c.firmware}</span>}
              <StatusBadge status={hwHealth(c.health)} label={c.state || 'OK'} />
              {c.battery && (
                <span className={`inline-flex items-center gap-1 ${tone(hwHealth(c.battery.health)).text}`}>
                  <BatteryCharging className="h-3.5 w-3.5" /> Batteria: {c.battery.state}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {h.arrays.length > 0 && (
        <ScrollX label={`Array del nodo ${h.node}`} className="border-t border-line">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-faint">
                <th className="py-2 pl-4 pr-2 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <Layers className="h-3 w-3" />
                    Array
                  </span>
                </th>
                <th className="px-2 py-2 font-medium">Livello</th>
                <th className="px-2 py-2 font-medium">Dimensione</th>
                <th className="px-2 py-2 pr-4 font-medium">Stato</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60">
              {h.arrays.map((a) => (
                <tr key={a.key} className={a.health === 'critical' ? 'bg-crit/[0.06]' : ''}>
                  <td className="py-2 pl-4 pr-2 font-medium">{a.name}</td>
                  <td className="px-2 py-2 font-mono text-xs">{a.level || '—'}</td>
                  <td className="px-2 py-2 text-muted">{a.size || '—'}</td>
                  <td className="px-2 py-2 pr-4">
                    <StatusBadge status={hwHealth(a.health)} label={a.state} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollX>
      )}

      {h.drives.length > 0 && (
        <ScrollX label={`Dischi del controller sul nodo ${h.node}`} className="border-t border-line">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-faint">
                <th className="py-2 pl-4 pr-2 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <HardDrive className="h-3 w-3" />
                    Slot
                  </span>
                </th>
                <th className="px-2 py-2 font-medium">Modello / Seriale</th>
                <th className="px-2 py-2 font-medium">Tipo</th>
                <th className="px-2 py-2 font-medium">Capacità</th>
                <th className="px-2 py-2 font-medium">Array</th>
                <th className="px-2 py-2 font-medium">Stato</th>
                <th className="px-2 py-2 pr-4 font-medium">Temp. / Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60">
              {h.drives.map((d, i) => {
                const eff = hwDriveStatus(d, thresholds);
                const meta = driveMeta(d, thresholds);
                return (
                  <tr key={d.controller + d.slot + i} className={eff === 'critical' ? 'bg-crit/[0.06]' : ''}>
                    <td className="py-2 pl-4 pr-2">
                      <div className="flex items-center gap-2">
                        <StatusDot status={eff} size="h-2 w-2" pulse={eff === 'critical'} />
                        <span className="font-mono text-xs">{d.slot}</span>
                      </div>
                    </td>
                    <td className="px-2 py-2">
                      <div className="max-w-[240px] truncate">{d.model || '—'}</div>
                      {d.serial && <div className="font-mono text-[11px] text-faint">{d.serial}</div>}
                    </td>
                    <td className="px-2 py-2 text-xs text-muted">{d.type || '—'}</td>
                    <td className="px-2 py-2 text-xs text-muted">{d.size || '—'}</td>
                    <td className="px-2 py-2 text-xs text-muted">{d.array || '—'}</td>
                    <td className="px-2 py-2">
                      <StatusBadge status={eff} label={d.state} />
                    </td>
                    <td className="px-2 py-2 pr-4 text-xs">
                      {meta.length ? (
                        <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                          {meta.map((m, k) => (
                            <span key={k} className={m.cls}>
                              {m.text}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollX>
      )}
    </div>
  );
}
