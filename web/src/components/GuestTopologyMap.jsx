import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowUpRight,
  Box,
  Cpu,
  HardDrive,
  Monitor,
  Server,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { RingGauge, ScrollX, StatusDot } from './ui.jsx';
import { bytes } from '../format.js';

/**
 * Mappa topologica visuale Nodo Proxmox → VM/CT con cavi SVG animati e selezione interattiva
 * (ispirata alla vista Virtual Machine Topology in stile NOC).
 *
 * @param {{ nodeGroups: any[], onSelectGuest: (g: any) => void }} props
 */
export function GuestTopologyMap({ nodeGroups, onSelectGuest }) {
  const [selectedNodeKey, setSelectedNodeKey] = useState(/** @type {string | null} */ (null));
  const [flows, setFlows] = useState(true);
  const [hoveredId, setHoveredId] = useState(/** @type {string | null} */ (null));

  const activeGroup = useMemo(() => {
    if (!nodeGroups.length) return null;
    return nodeGroups.find((g) => g.key === selectedNodeKey) || nodeGroups[0];
  }, [nodeGroups, selectedNodeKey]);

  if (!activeGroup) return null;

  // Mostra fino a 16 macchine sulla mappa SVG per mantenere linee leggibili e pulite
  const shown = activeGroup.guests.slice(0, 16);
  const extraCount = Math.max(0, activeGroup.guests.length - shown.length);
  const rowH = 58;
  const svgH = Math.max(260, shown.length * rowH + 36);
  const hubY = svgH / 2;

  const nodeCpuPct =
    activeGroup.nodeOnline && typeof activeGroup.nodeCpu === 'number'
      ? Math.round(activeGroup.nodeCpu * 100)
      : 0;
  const nodeMemPct =
    activeGroup.nodeOnline && activeGroup.nodeMaxMem
      ? Math.round((activeGroup.nodeMem / activeGroup.nodeMaxMem) * 100)
      : 0;

  return (
    <section aria-label="Mappa visuale Nodi e VM" className="card overflow-hidden">
      {/* Barra superiore selezione nodo + toggle flussi animati */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3.5">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Seleziona nodo nella mappa"
        >
          {nodeGroups.map((ng) => {
            const active = ng.key === activeGroup.key;
            return (
              <button
                key={ng.key}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedNodeKey(ng.key)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'border-[#2563eb] bg-[#2563eb] text-white shadow-[0_6px_16px_-6px_rgb(37_99_235/0.6)]'
                    : 'border-line bg-surface-2 text-muted hover:border-line-strong hover:text-fg'
                }`}
              >
                <StatusDot status={ng.nodeOnline ? 'ok' : 'critical'} size="h-2 w-2" pulse={false} />
                <span>
                  {ng.site ? `${ng.site} · ` : ''}
                  {ng.node}
                </span>
                <span className="opacity-75">({ng.guests.length})</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          aria-pressed={flows}
          onClick={() => setFlows((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
            flows
              ? 'border-accent/45 bg-accent/15 text-accent-text'
              : 'border-line bg-surface-2 text-muted hover:text-fg'
          }`}
        >
          <Activity className="h-3.5 w-3.5" />
          Flussi live
        </button>
      </div>

      {/* Canvas topologico interattivo (scorre orizzontalmente solo su telefoni stretti) */}
      <ScrollX label="Topologia Nodo e VM">
        <div className="topo-canvas min-w-[780px] p-5">
          <div className="grid grid-cols-[240px_140px_1fr] items-center">
            {/* 1. HUB NODO PROXMOX A SINISTRA */}
            <div className="rounded-2xl border border-accent/45 bg-surface/95 p-4 shadow-[0_0_28px_-10px_rgb(59_130_246/0.55)]">
              <div className="flex items-center gap-2.5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#2563eb] to-[#1d4ed8] text-white shadow-[0_6px_18px_-4px_rgb(37_99_235/0.65)]">
                  <Server className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-accent-text">
                    {activeGroup.site || 'Host Proxmox'}
                  </div>
                  <div className="truncate text-sm font-bold text-fg">{activeGroup.node}</div>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <div className="flex flex-col items-center rounded-xl border border-line bg-surface-2/60 p-2.5">
                  <RingGauge value={nodeCpuPct} size={42} stroke={3.5} warn={80} crit={95} />
                  <div className="mt-1 text-[10px] font-semibold uppercase text-faint">CPU Nodo</div>
                  <div className="font-mono text-xs font-bold text-fg">{nodeCpuPct}%</div>
                </div>
                <div className="flex flex-col items-center rounded-xl border border-line bg-surface-2/60 p-2.5">
                  <RingGauge value={nodeMemPct} size={42} stroke={3.5} warn={85} crit={95} />
                  <div className="mt-1 text-[10px] font-semibold uppercase text-faint">RAM Nodo</div>
                  <div className="font-mono text-xs font-bold text-fg">{nodeMemPct}%</div>
                </div>
              </div>

              <div className="mt-3 space-y-1 border-t border-line/70 pt-2.5 text-[11px] text-muted">
                <div className="flex justify-between">
                  <span>Macchine accese</span>
                  <strong className="font-mono text-ok">
                    {activeGroup.runningCount}/{activeGroup.guests.length}
                  </strong>
                </div>
                {activeGroup.nodeMaxMem > 0 && (
                  <div className="flex justify-between">
                    <span>RAM assegnata</span>
                    <strong className={`font-mono ${activeGroup.overcommit ? 'text-warn' : 'text-fg'}`}>
                      {bytes(activeGroup.assignedRam)} / {bytes(activeGroup.nodeMaxMem)}
                    </strong>
                  </div>
                )}
              </div>

              <Link
                to={`/servers/${activeGroup.serverId}`}
                className="btn-ghost mt-3 w-full justify-center py-1.5 text-xs"
              >
                Apri server <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {/* 2. CAVI SVG ANIMATI NODO → OGNI VM/CT */}
            <svg
              viewBox={`0 0 140 ${svgH}`}
              className="h-full w-[140px] overflow-visible"
              style={{ height: svgH }}
              aria-hidden="true"
            >
              {shown.map((g, idx) => {
                const isOn = g.status === 'running';
                const isVm = g.type === 'qemu';
                const y = 18 + idx * rowH + rowH / 2;
                const d = `M 0 ${hubY} C 64 ${hubY}, 76 ${y}, 140 ${y}`;
                const stroke = !isOn ? '#475569' : isVm ? '#3b82f6' : '#06b6d4';
                const active = hoveredId === g.key;
                const dur = isOn ? `${2.2 + (idx % 4) * 0.45}s` : '0s';
                return (
                  <g key={g.key}>
                    <path
                      d={d}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={active ? 2.5 : isOn ? 1.6 : 1}
                      strokeDasharray={isOn ? undefined : '4 4'}
                      opacity={active ? 0.95 : isOn ? 0.55 : 0.25}
                    />
                    {flows && isOn && (
                      <circle r={active ? 3.8 : 2.6} fill={stroke}>
                        <animateMotion dur={dur} repeatCount="indefinite" path={d} />
                      </circle>
                    )}
                  </g>
                );
              })}
            </svg>

            {/* 3. COLONNA DESTRA: SCHEDE VISUALI VM / CT */}
            <div className="space-y-2 py-2">
              {shown.map((g) => {
                const isOn = g.status === 'running';
                const isVm = g.type === 'qemu';
                const cpuPct = isOn && typeof g.cpu === 'number' ? Math.round(g.cpu * 100) : 0;
                const memPct = isOn && g.maxmem ? Math.round((g.mem / g.maxmem) * 100) : 0;
                const bkBad =
                  g.bkState &&
                  (g.bkState.kind === 'nojob' || g.bkState.kind === 'none' || g.bkState.kind === 'old');
                return (
                  <button
                    key={g.key}
                    type="button"
                    onClick={() => onSelectGuest(g)}
                    onMouseEnter={() => setHoveredId(g.key)}
                    onMouseLeave={() => setHoveredId(null)}
                    className={`flex h-[50px] w-full items-center justify-between gap-3 rounded-xl border px-3.5 text-left transition ${
                      hoveredId === g.key
                        ? 'border-accent bg-accent/[0.1] shadow-[0_0_16px_-6px_rgb(59_130_246/0.6)]'
                        : isOn
                          ? 'border-line bg-surface/95 hover:border-line-strong'
                          : 'border-line/60 bg-surface/50 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg border ${
                          !isOn
                            ? 'border-line bg-surface-3 text-faint'
                            : isVm
                              ? 'border-accent/35 bg-accent/15 text-accent-text'
                              : 'border-info/35 bg-info/15 text-info'
                        }`}
                      >
                        {isVm ? <Monitor className="h-3.5 w-3.5" /> : <Box className="h-3.5 w-3.5" />}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <StatusDot status={isOn ? 'ok' : 'disabled'} size="h-2 w-2" pulse={false} />
                          <span className="truncate text-xs font-bold text-fg">{g.name}</span>
                          <span className="font-mono text-[10px] text-faint">#{g.vmid}</span>
                        </div>
                        <div className="text-[10px] text-muted">
                          {isVm ? 'VM' : 'CT'} · {g.maxcpu || '?'} vCPU · {g.maxmem ? bytes(g.maxmem) : '—'}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-3 text-[11px]">
                      {isOn ? (
                        <>
                          <span className="inline-flex items-center gap-1 font-mono text-muted">
                            <Cpu className="h-3 w-3 text-accent-text" /> {cpuPct}%
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono text-muted">
                            <HardDrive className="h-3 w-3 text-info" /> RAM {memPct}%
                          </span>
                        </>
                      ) : (
                        <span className="rounded bg-surface-3 px-2 py-0.5 text-[10px] text-faint">
                          Spenta
                        </span>
                      )}
                      {g.bkState &&
                        (bkBad ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 text-[10px] font-semibold text-warn"
                            title="Backup da verificare"
                          >
                            <ShieldAlert className="h-3 w-3" /> Backup
                          </span>
                        ) : g.bkState.status === 'ok' ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-full border border-ok/35 bg-ok/10 px-2 py-0.5 text-[10px] font-semibold text-ok"
                            title="Backup OK"
                          >
                            <ShieldCheck className="h-3 w-3" /> OK
                          </span>
                        ) : null)}
                    </div>
                  </button>
                );
              })}
              {extraCount > 0 && (
                <p className="pt-1 text-center text-xs text-muted">
                  + altre {extraCount} macchine su questo nodo (visibili in Griglia Visuale o Tabella)
                </p>
              )}
            </div>
          </div>
        </div>
      </ScrollX>
    </section>
  );
}
