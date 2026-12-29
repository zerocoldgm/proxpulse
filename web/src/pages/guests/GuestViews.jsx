import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Box,
  CheckCircle2,
  Clock,
  ExternalLink,
  HardDrive,
  Monitor,
  Server,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { Bar, Card, CardHeader, RingGauge, ScrollX, StatusBadge, StatusDot } from '../../components/ui.jsx';
import { Drawer } from '../../components/Drawer.jsx';
import { bytes, uptime } from '../../format.js';

export function backupPillInfo(bkState) {
  if (!bkState) return null;
  if (bkState.status === 'ok') return { tone: 'ok', label: 'Backup OK', icon: ShieldCheck };
  if (bkState.status === 'disabled') return { tone: 'muted', label: 'Esclusa', icon: null };
  if (bkState.kind === 'nojob') return { tone: 'critical', label: 'Nessun job', icon: ShieldAlert };
  if (bkState.kind === 'none') return { tone: 'critical', label: 'Mai salvata', icon: ShieldAlert };
  return {
    tone: bkState.status === 'critical' ? 'critical' : 'warning',
    label: 'Backup vecchio',
    icon: ShieldAlert,
  };
}

/** Griglia visuale delle VM / CT raggruppate per nodo Proxmox fisico. */
export function GuestGrid({ nodeGroups, onSelectGuest }) {
  return (
    <div key="guests-grid" className="pp-enter space-y-5">
      {nodeGroups.map((ng) => {
        const nodeCpuPct = ng.nodeOnline && typeof ng.nodeCpu === 'number' ? Math.round(ng.nodeCpu * 100) : 0;
        const nodeMemPct =
          ng.nodeOnline && ng.nodeMaxMem ? Math.round((ng.nodeMem / ng.nodeMaxMem) * 100) : 0;
        return (
          <section key={ng.key} aria-label={`Macchine sul nodo ${ng.node}`} className="card overflow-hidden">
            {/* Header visuale del nodo fisico con carico CPU/RAM e badge overcommit */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-accent/35 bg-accent/15 text-accent-text">
                  <Server className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusDot status={ng.nodeOnline ? 'ok' : 'critical'} size="h-2 w-2" pulse={false} />
                    <h2 className="truncate text-sm font-bold text-fg">
                      {ng.site ? `${ng.site} · ` : ''}
                      {ng.node}
                    </h2>
                    <span className="rounded-full border border-line bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-muted">
                      {ng.runningCount}/{ng.guests.length} accese
                    </span>
                    {ng.overcommit && <StatusBadge status="warning" label={`RAM ${ng.overcommitPct}%`} />}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-muted">
                    <span>CPU nodo {nodeCpuPct}%</span>
                    {ng.nodeMaxMem > 0 && (
                      <span>
                        RAM nodo {nodeMemPct}% ({bytes(ng.nodeMem)} / {bytes(ng.nodeMaxMem)})
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {ng.guiUrl && (
                  <a
                    href={ng.guiUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-ghost px-2.5 py-1.5 text-xs"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> GUI
                  </a>
                )}
                <Link to={`/servers/${ng.serverId}`} className="btn-ghost px-2.5 py-1.5 text-xs">
                  Apri server <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>

            {/* Griglia di schede visuali per ogni VM / CT */}
            <div className="topo-canvas grid gap-3.5 p-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {ng.guests.map((g) => {
                const isOn = g.status === 'running';
                const isVm = g.type === 'qemu';
                const cpuPct = isOn && typeof g.cpu === 'number' ? Math.round(g.cpu * 100) : 0;
                const memPct = isOn && g.maxmem ? Math.round((g.mem / g.maxmem) * 100) : 0;
                const bk = backupPillInfo(g.bkState);
                const BkIcon = bk?.icon;

                return (
                  <button
                    key={g.key}
                    type="button"
                    onClick={() => onSelectGuest(g)}
                    className={`group flex flex-col justify-between gap-3 rounded-2xl border p-4 text-left transition-all ${
                      isOn
                        ? 'border-line bg-surface/95 hover:-translate-y-0.5 hover:border-accent/60 hover:shadow-[0_10px_28px_-12px_rgb(59_130_246/0.55)]'
                        : 'border-line/80 bg-surface-2/40 hover:border-line-strong'
                    }`}
                  >
                    {/* Riga 1: Icona VM/CT + Nome + VMID + LED */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl border ${
                            !isOn
                              ? 'border-line bg-surface-3 text-faint'
                              : isVm
                                ? 'border-accent/40 bg-gradient-to-br from-[#2563eb]/25 to-[#1d4ed8]/10 text-accent-text'
                                : 'border-info/40 bg-gradient-to-br from-[#06b6d4]/25 to-[#0284c7]/10 text-info'
                          }`}
                        >
                          {isVm ? <Monitor className="h-4 w-4" /> : <Box className="h-4 w-4" />}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-bold text-fg group-hover:text-accent-text">
                              {g.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 font-mono text-[10px] text-muted">
                            <span>{isVm ? 'VM' : 'CT'}</span>
                            <span>·</span>
                            <span>#{g.vmid}</span>
                            {isOn && g.uptime > 0 && (
                              <>
                                <span>·</span>
                                <span className="text-faint">{uptime(g.uptime)}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      <StatusDot status={isOn ? 'ok' : 'disabled'} size="h-2.5 w-2.5" pulse={false} />
                    </div>

                    {/* Riga 2: Indicatori circolari CPU & RAM dal vivo (o specifiche se spenta) */}
                    {isOn ? (
                      <div className="grid grid-cols-2 gap-2">
                        <div className="flex items-center gap-2.5 rounded-xl border border-line/80 bg-surface-2/60 p-2.5">
                          <RingGauge value={cpuPct} size={36} stroke={3.5} warn={80} crit={95} />
                          <div className="min-w-0">
                            <div className="text-[10px] font-semibold uppercase text-faint">CPU</div>
                            <div className="font-mono text-xs font-bold text-fg">{cpuPct}%</div>
                            <div className="truncate font-mono text-[10px] text-muted">
                              {g.maxcpu || '?'} vCPU
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 rounded-xl border border-line/80 bg-surface-2/60 p-2.5">
                          <RingGauge value={memPct} size={36} stroke={3.5} warn={85} crit={95} />
                          <div className="min-w-0">
                            <div className="text-[10px] font-semibold uppercase text-faint">RAM</div>
                            <div className="font-mono text-xs font-bold text-fg">{memPct}%</div>
                            <div className="truncate font-mono text-[10px] text-muted">
                              {g.maxmem ? bytes(g.maxmem) : '—'}
                            </div>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between rounded-xl border border-line/60 bg-surface-2/40 px-3 py-2.5 text-xs text-muted">
                        <span className="font-medium text-muted">Macchina spenta</span>
                        <span className="font-mono text-[11px]">
                          {g.maxcpu || '?'} vCPU · {g.maxmem ? bytes(g.maxmem) : '—'}
                        </span>
                      </div>
                    )}

                    {/* Riga 3: Disco + Scudo Backup */}
                    <div className="flex items-center justify-between gap-2 border-t border-line/70 pt-2.5 text-[11px]">
                      <span className="inline-flex items-center gap-1 font-mono text-muted">
                        <HardDrive className="h-3 w-3 text-faint" />
                        {g.maxdisk ? bytes(g.maxdisk) : '—'}
                      </span>
                      {bk && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                            bk.tone === 'ok'
                              ? 'border-ok/35 bg-ok/10 text-ok'
                              : bk.tone === 'critical'
                                ? 'border-crit/40 bg-crit/10 text-crit'
                                : bk.tone === 'warning'
                                  ? 'border-warn/40 bg-warn/10 text-warn'
                                  : 'border-line bg-surface-3 text-faint'
                          }`}
                        >
                          {BkIcon && <BkIcon className="h-3 w-3" />}
                          {bk.label}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** Tabella compatta delle VM e Container filtrati. */
export function GuestTable({ guests, onSelectGuest }) {
  return (
    <Card>
      <CardHeader
        icon={Server}
        title={`Tutte le macchine (${guests.length})`}
        subtitle="Clicca una riga per aprire i dettagli della macchina"
      />
      <ScrollX label="Elenco VM e Container">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-faint">
              <th className="px-5 py-2.5 font-medium">VM / CT</th>
              <th className="px-3 py-2.5 font-medium">Sede · Nodo</th>
              <th className="px-3 py-2.5 font-medium">Stato</th>
              <th className="px-3 py-2.5 font-medium">CPU</th>
              <th className="px-3 py-2.5 font-medium">RAM</th>
              <th className="px-3 py-2.5 text-right font-medium">Disco</th>
              <th className="px-5 py-2.5 font-medium">Backup</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {guests.map((g) => {
              const isOn = g.status === 'running';
              const cpuPct = isOn && typeof g.cpu === 'number' ? Math.round(g.cpu * 100) : 0;
              const memPct = isOn && g.maxmem ? Math.round((g.mem / g.maxmem) * 100) : 0;
              return (
                <tr key={g.key} className="transition hover:bg-surface-2/50">
                  <td className="px-5 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-muted">
                        {g.type === 'qemu' ? 'VM' : 'CT'}
                      </span>
                      <span className="font-mono text-xs text-muted">{g.vmid}</span>
                      <button
                        type="button"
                        onClick={() => onSelectGuest(g)}
                        className="font-semibold text-fg hover:text-accent-text"
                      >
                        {g.name}
                      </button>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-muted">
                    <Link to={`/servers/${g.serverId}`} className="hover:text-accent-text">
                      {g.site ? `${g.site} · ` : ''}
                      {g.node}
                    </Link>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="inline-flex items-center gap-1.5 text-xs">
                      <StatusDot status={isOn ? 'ok' : 'disabled'} size="h-2 w-2" pulse={false} />
                      <span className={isOn ? 'text-fg' : 'text-muted'}>
                        {isOn ? (g.uptime ? `Accesa · ${uptime(g.uptime)}` : 'Accesa') : 'Spenta'}
                      </span>
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    {isOn ? (
                      <div className="flex w-24 items-center gap-2">
                        <Bar value={cpuPct} warn={80} crit={95} />
                        <span className="w-8 text-right font-mono text-xs text-muted">{cpuPct}%</span>
                      </div>
                    ) : (
                      <span className="text-xs text-faint">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {isOn && g.maxmem ? (
                      <div className="w-32">
                        <div className="flex justify-between font-mono text-[10px] text-muted">
                          <span>{bytes(g.mem)}</span>
                          <span>{bytes(g.maxmem)}</span>
                        </div>
                        <Bar value={memPct} warn={85} crit={95} />
                      </div>
                    ) : g.maxmem ? (
                      <span className="font-mono text-xs text-faint">{bytes(g.maxmem)}</span>
                    ) : (
                      <span className="text-xs text-faint">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs text-muted">
                    {g.maxdisk ? bytes(g.maxdisk) : '—'}
                  </td>
                  <td className="px-5 py-2.5">
                    {!g.bkState ? (
                      <span className="text-xs text-faint">—</span>
                    ) : g.bkState.status === 'ok' ? (
                      <span className="inline-flex items-center gap-1 text-xs text-ok">
                        <CheckCircle2 className="h-3.5 w-3.5" /> OK
                      </span>
                    ) : g.bkState.status === 'disabled' ? (
                      <span className="text-xs text-faint">Esclusa</span>
                    ) : (
                      <StatusBadge
                        status={g.bkState.status}
                        label={
                          g.bkState.kind === 'nojob'
                            ? 'Nessun job'
                            : g.bkState.kind === 'none'
                              ? 'Mai salvata'
                              : 'Vecchio'
                        }
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollX>
    </Card>
  );
}

/** Drawer ispettore visuale quando si clicca una VM o un Container. */
export function GuestDrawer({ guest, onClose }) {
  const isOn = guest.status === 'running';
  const cpuPct = isOn && typeof guest.cpu === 'number' ? Math.round(guest.cpu * 100) : 0;
  const memPct = isOn && guest.maxmem ? Math.round((guest.mem / guest.maxmem) * 100) : 0;
  const bk = backupPillInfo(guest.bkState);

  return (
    <Drawer
      title={`${guest.name} (#${guest.vmid})`}
      subtitle={`${guest.type === 'qemu' ? 'Macchina Virtuale (VM)' : 'Container LXC (CT)'} · ${guest.fullServerName} · nodo ${guest.node}`}
      onClose={onClose}
      footer={
        <>
          {guest.guiUrl && (
            <a href={guest.guiUrl} target="_blank" rel="noreferrer" className="btn-ghost text-xs">
              <ExternalLink className="h-3.5 w-3.5" /> Apri GUI Proxmox
            </a>
          )}
          <Link to={`/servers/${guest.serverId}`} className="btn-primary text-xs">
            Vai al server <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </>
      }
    >
      <div className="space-y-4">
        <div
          className={`flex items-center justify-between rounded-2xl border p-4 ${
            isOn ? 'border-ok/40 bg-ok/[0.06]' : 'border-line bg-surface-2/50'
          }`}
        >
          <div className="flex items-center gap-3">
            <StatusDot status={isOn ? 'ok' : 'disabled'} size="h-3 w-3" pulse={false} />
            <div>
              <div className="text-sm font-bold text-fg">
                {isOn ? 'Macchina accesa e operativa' : 'Macchina spenta'}
              </div>
              {isOn && guest.uptime > 0 && (
                <div className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted">
                  <Clock className="h-3 w-3" /> Attiva da {uptime(guest.uptime)}
                </div>
              )}
            </div>
          </div>
          <StatusBadge status={isOn ? 'ok' : 'disabled'} label={isOn ? 'RUNNING' : 'STOPPED'} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col items-center rounded-2xl border border-line bg-surface-2/50 p-4">
            <RingGauge value={cpuPct} size={56} stroke={4.5} warn={80} crit={95} />
            <div className="mt-2 text-xs font-semibold text-fg">CPU · {cpuPct}%</div>
            <div className="font-mono text-[11px] text-muted">{guest.maxcpu || '?'} vCPU assegnate</div>
          </div>
          <div className="flex flex-col items-center rounded-2xl border border-line bg-surface-2/50 p-4">
            <RingGauge value={memPct} size={56} stroke={4.5} warn={85} crit={95} />
            <div className="mt-2 text-xs font-semibold text-fg">RAM · {memPct}%</div>
            <div className="font-mono text-[11px] text-muted">
              {isOn ? `${bytes(guest.mem)} / ` : ''}
              {guest.maxmem ? bytes(guest.maxmem) : '—'}
            </div>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-xl border border-line bg-surface-2/40 p-3">
            <dt className="text-[10px] uppercase tracking-wider text-faint">Spazio disco</dt>
            <dd className="mt-1 font-mono font-bold text-fg">{guest.maxdisk ? bytes(guest.maxdisk) : '—'}</dd>
          </div>
          <div className="rounded-xl border border-line bg-surface-2/40 p-3">
            <dt className="text-[10px] uppercase tracking-wider text-faint">Protezione Backup</dt>
            <dd className="mt-1 font-semibold text-fg">{bk ? bk.label : 'Non verificato'}</dd>
          </div>
          <div className="rounded-xl border border-line bg-surface-2/40 p-3">
            <dt className="text-[10px] uppercase tracking-wider text-faint">Sede</dt>
            <dd className="mt-1 font-semibold text-fg">{guest.site || '—'}</dd>
          </div>
          <div className="rounded-xl border border-line bg-surface-2/40 p-3">
            <dt className="text-[10px] uppercase tracking-wider text-faint">Nodo fisico</dt>
            <dd className="mt-1 font-mono font-semibold text-fg">{guest.node}</dd>
          </div>
        </dl>
      </div>
    </Drawer>
  );
}
