import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  Crosshair,
  Maximize2,
  Minimize2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { RingGauge, StatusBadge, StatusDot } from './ui.jsx';

const FLOW_KEY = 'pp_topo_flow';

/**
 * @typedef {object} TopoNode
 * @property {string} id
 * @property {string} title
 * @property {string} [subtitle]
 * @property {string} [meta]
 * @property {'ok' | 'warning' | 'critical' | 'offline' | 'pending' | 'info' | 'disabled'} status
 * @property {import('react').ElementType} [icon]
 * @property {'blue' | 'orange' | 'emerald' | 'rose' | 'violet' | 'cyan' | 'amber' | 'slate'} [accent]
 * @property {number | null} [ring]         percentuale circolare (0..100)
 * @property {boolean} [ringInvert]         true per usura SSD (basso = peggio)
 * @property {number} [ringWarn]
 * @property {number} [ringCrit]
 * @property {string} [badge]               piccola etichetta (es. PVE, PBS, RAID 10)
 * @property {string} [link]                collegamento opzionale per "Apri dettagli"
 * @property {string} [linkLabel]
 * @property {string} [copyText]            es. seriale del disco copiabile al volo
 * @property {string} [copyLabel]
 * @property {{ label: string, value: string }[]} [details]
 */

/**
 * @typedef {{ id: string, title: string, subtitle?: string, width?: number, nodes: TopoNode[] }} TopoColumn
 * @typedef {{ from: string, to: string, status?: string, color?: string }} TopoEdge
 */

const NODE_H = 66;
const ROW_GAP = 14;
const COL_GAP = 86;
const PAD_X = 32;
const PAD_TOP = 64;
const PAD_BOTTOM = 36;

const ACCENT_ICON = {
  blue: 'bg-accent/15 text-accent-text border-accent/30',
  orange: 'bg-pve/15 text-pve border-pve/30',
  emerald: 'bg-ok/15 text-ok border-ok/30',
  rose: 'bg-crit/15 text-crit border-crit/30',
  violet: 'bg-[#8b5cf6]/15 text-[#8b5cf6] border-[#8b5cf6]/30',
  cyan: 'bg-info/15 text-info border-info/30',
  amber: 'bg-warn/15 text-warn border-warn/30',
  slate: 'bg-surface-3 text-muted border-line',
};

const EDGE_COLOR = {
  critical: '#f25449',
  warning: '#f59e0b',
  offline: '#f25449',
  ok: '#3b82f6',
  info: '#38bdf8',
  pending: '#64748b',
};

/** Raccoglie tutti i nodi e gli archi connessi (a monte e a valle) a partire da `startId`. */
function connectedSubgraph(startId, edges) {
  const nodes = new Set([startId]);
  const forward = new Map();
  const backward = new Map();
  for (const e of edges) {
    if (!forward.has(e.from)) forward.set(e.from, []);
    if (!backward.has(e.to)) backward.set(e.to, []);
    forward.get(e.from).push(e.to);
    backward.get(e.to).push(e.from);
  }
  const walk = (adj) => {
    const q = [startId];
    while (q.length) {
      const cur = q.shift();
      for (const nxt of adj.get(cur) || []) {
        if (!nodes.has(nxt)) {
          nodes.add(nxt);
          q.push(nxt);
        }
      }
    }
  };
  walk(forward);
  walk(backward);
  const edgeKeys = new Set();
  for (const e of edges) {
    if (nodes.has(e.from) && nodes.has(e.to)) edgeKeys.add(`${e.from}->${e.to}`);
  }
  return { nodes, edgeKeys };
}

/**
 * Motore topologico interattivo (stile AtlasPVE) in React + SVG puro:
 * colonne ordinate da sinistra a destra, curve Bézier con stato colorato, focus selettivo,
 * zoom/pan fluidi e barra ispettore in basso per il nodo selezionato.
 *
 * @param {{
 *   title: string,
 *   summary?: string,
 *   columns: TopoColumn[],
 *   edges: TopoEdge[],
 *   emptyText?: string,
 *   defaultSelectedId?: string | null,
 * }} props
 */
export function TopologyCanvas({
  title,
  summary,
  columns,
  edges,
  emptyText = 'Nessun elemento da visualizzare nella mappa.',
  defaultSelectedId = null,
}) {
  const rawUid = useId();
  const svgUid = useMemo(() => rawUid.replace(/[^a-zA-Z0-9_-]/g, ''), [rawUid]);
  const viewportRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const [selectedId, setSelectedId] = useState(/** @type {string | null} */ (defaultSelectedId));
  const [focusMode, setFocusMode] = useState(true);
  const [flowOn, setFlowOn] = useState(() => {
    try {
      const saved = localStorage.getItem(FLOW_KEY);
      if (saved === '0') return false;
    } catch {
      /* ignore */
    }
    return true;
  });
  const [reducedMotion, setReducedMotion] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [expanded, setExpanded] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const dragStart = useRef({ x: 0, y: 0, px: 0, py: 0 });

  useEffect(() => {
    try {
      localStorage.setItem(FLOW_KEY, flowOn ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [flowOn]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const animateFlows = flowOn && !reducedMotion;

  // Calcolo deterministico delle coordinate (x, y, w, h) per ogni colonna e nodo
  const layout = useMemo(() => {
    const nonEmpty = columns.filter((c) => c.nodes.length > 0);
    if (!nonEmpty.length) return { cols: [], pos: new Map(), nodeById: new Map(), width: 800, height: 320 };

    const maxNodes = Math.max(...nonEmpty.map((c) => c.nodes.length));
    const innerH = maxNodes * NODE_H + Math.max(0, maxNodes - 1) * ROW_GAP;
    const height = Math.max(340, PAD_TOP + innerH + PAD_BOTTOM);

    let x = PAD_X;
    const cols = [];
    /** @type {Map<string, { x: number, y: number, w: number, h: number }>} */
    const pos = new Map();
    /** @type {Map<string, TopoNode>} */
    const nodeById = new Map();

    for (const col of nonEmpty) {
      const w = col.width || 226;
      const colH = col.nodes.length * NODE_H + Math.max(0, col.nodes.length - 1) * ROW_GAP;
      // Nelle mappe compatte centra verticalmente; nelle mappe alte (molti dischi) allinea in alto
      // così tutte e 4 le colonne risultano subito leggibili senza spazi vuoti.
      const startY = maxNodes > 8 ? PAD_TOP : PAD_TOP + Math.round((innerH - colH) / 2);
      cols.push({ ...col, x, w });
      col.nodes.forEach((n, idx) => {
        const y = startY + idx * (NODE_H + ROW_GAP);
        pos.set(n.id, { x, y, w, h: NODE_H });
        nodeById.set(n.id, n);
      });
      x += w + COL_GAP;
    }

    const width = x - COL_GAP + PAD_X;
    return { cols, pos, nodeById, width, height };
  }, [columns]);

  // Adatta automaticamente lo zoom iniziale alla larghezza disponibile del contenitore
  const fit = useCallback(() => {
    const el = viewportRef.current;
    if (!el || !layout.width) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const scaleX = (rect.width - 28) / layout.width;
    const scaleY = (rect.height - 28) / layout.height;
    const tallGraph = layout.height > rect.height * 1.4;
    const rawZoom = tallGraph ? Math.min(1, scaleX) : Math.min(1, scaleX, scaleY);
    const nextZoom = Math.max(tallGraph ? 0.72 : 0.55, rawZoom);
    const scaledW = layout.width * nextZoom;
    const scaledH = layout.height * nextZoom;
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({
      x: Math.max(12, Math.round((rect.width - scaledW) / 2)),
      y: tallGraph ? 10 : Math.max(10, Math.round((rect.height - scaledH) / 2)),
    });
  }, [layout.height, layout.width]);

  useEffect(() => {
    fit();
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => fit());
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit, expanded]);

  // Se il nodo selezionato non esiste più dopo un refresh, azzera la selezione
  const activeId = selectedId && layout.nodeById.has(selectedId) ? selectedId : null;
  const selectedNode = activeId ? layout.nodeById.get(activeId) || null : null;

  const connected = useMemo(() => (activeId ? connectedSubgraph(activeId, edges) : null), [activeId, edges]);

  const onPointerDown = (e) => {
    if (e.target.closest('button, a')) return;
    setDragging(true);
    dragStart.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (!dragging) return;
    setPan({
      x: dragStart.current.px + (e.clientX - dragStart.current.x),
      y: dragStart.current.py + (e.clientY - dragStart.current.y),
    });
  };
  const onPointerUp = () => setDragging(false);

  const stepZoom = (delta) => setZoom((z) => Number(Math.max(0.4, Math.min(1.5, z + delta)).toFixed(2)));

  const copyValue = async (txt) => {
    try {
      await navigator.clipboard.writeText(txt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard non disponibile */
    }
  };

  if (!layout.cols.length) {
    return <div className="card p-10 text-center text-sm text-muted">{emptyText}</div>;
  }

  return (
    <section className="card overflow-hidden" aria-label={title}>
      {/* Barra strumenti della mappa */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <h2 className="truncate text-sm font-semibold">{title}</h2>
          <div className="hidden items-center gap-3 text-[11px] text-muted md:flex">
            <span className="inline-flex items-center gap-1.5">
              <StatusDot status="ok" size="h-2 w-2" pulse={false} /> OK
            </span>
            <span className="inline-flex items-center gap-1.5">
              <StatusDot status="warning" size="h-2 w-2" pulse={false} /> Attenzione
            </span>
            <span className="inline-flex items-center gap-1.5">
              <StatusDot status="critical" size="h-2 w-2" pulse={false} /> Critico
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            className="btn-ghost px-2 py-1.5"
            onClick={() => stepZoom(0.15)}
            aria-label="Ingrandisci mappa"
            title="Ingrandisci"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            className="btn-ghost px-2 py-1.5"
            onClick={() => stepZoom(-0.15)}
            aria-label="Riduci mappa"
            title="Riduci"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            className="btn-ghost px-2 py-1.5"
            onClick={fit}
            aria-label="Adatta mappa allo schermo"
            title="Adatta vista"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-pressed={flowOn}
            onClick={() => setFlowOn((v) => !v)}
            title="Attiva o disattiva l'animazione dei flussi dati tra i nodi"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              flowOn
                ? 'border-[#2563eb] bg-[#2563eb] text-white'
                : 'border-line bg-surface-2 text-muted hover:text-fg'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Flussi</span>
          </button>
          <button
            type="button"
            aria-pressed={focusMode}
            onClick={() => setFocusMode((f) => !f)}
            title="Evidenzia solo il ramo collegato al nodo selezionato"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              focusMode
                ? 'border-[#2563eb] bg-[#2563eb] text-white'
                : 'border-line bg-surface-2 text-muted hover:text-fg'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Focus</span>
          </button>
          <button
            type="button"
            className="btn-ghost px-2 py-1.5"
            onClick={() => setExpanded((e) => !e)}
            aria-label={expanded ? 'Riduci altezza mappa' : 'Espandi altezza mappa'}
            title={expanded ? 'Riduci' : 'Espandi'}
          >
            {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
          {summary && <span className="ml-2 hidden text-xs text-muted xl:inline">{summary}</span>}
        </div>
      </div>

      {/* Canvas topologico interattivo con griglia a puntini */}
      <div
        ref={viewportRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={(e) => {
          if (e.target === e.currentTarget) setSelectedId(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setSelectedId(null);
        }}
        className={`topo-canvas relative w-full overflow-hidden select-none ${
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        } ${expanded ? 'h-[800px]' : 'h-[600px]'}`}
      >
        <div
          style={{
            width: layout.width,
            height: layout.height,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
          }}
          className="relative"
        >
          {/* Intestazioni di colonna */}
          {layout.cols.map((col) => (
            <div
              key={col.id}
              style={{ left: col.x, top: 14, width: col.w }}
              className="pointer-events-none absolute text-center"
            >
              <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
                {col.title}
              </div>
              {col.subtitle && <div className="text-[10px] text-faint">{col.subtitle}</div>}
            </div>
          ))}

          {/* Curve Bézier SVG con flussi di dati animati (stato live vs offline) */}
          <svg
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="pointer-events-none absolute inset-0 overflow-visible"
            aria-hidden="true"
          >
            <defs>
              <filter id={`topo-glow-${svgUid}`} x="-60%" y="-60%" width="220%" height="220%">
                <feGaussianBlur stdDeviation="2.6" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>
            {edges.map((edge, idx) => {
              const a = layout.pos.get(edge.from);
              const b = layout.pos.get(edge.to);
              if (!a || !b) return null;
              const x1 = a.x + a.w;
              const y1 = a.y + a.h / 2;
              const x2 = b.x;
              const y2 = b.y + b.h / 2;
              const dx = Math.max(36, Math.abs(x2 - x1) * 0.52);
              const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
              const key = `${edge.from}->${edge.to}`;
              const pathId = `pp-edge-${svgUid}-${idx}`;
              const isHighlighted = connected ? connected.edgeKeys.has(key) : false;
              const isDimmed = Boolean(connected && focusMode && !isHighlighted);
              const st = edge.status || 'ok';
              const isOffline = st === 'offline' || st === 'disabled';
              const stroke = edge.color || EDGE_COLOR[st] || EDGE_COLOR.ok;
              const isCrit = st === 'critical';
              const isWarn = st === 'warning';
              const isIssue = isCrit || isWarn;
              const baseWidth = isHighlighted ? 2.2 : isIssue ? 1.8 : 1.4;
              const opacity = isDimmed ? 0.12 : isHighlighted ? 0.98 : isIssue ? 0.88 : 0.62;
              const showFlow = animateFlows && !isOffline && !isDimmed;

              // Velocità e sfasamento naturale: linee sane fluide, warning/critical più rapide, offline ferme
              const durSec = isHighlighted ? 1.9 : isCrit ? 1.7 : isWarn ? 2.3 : 3.1 + (idx % 4) * 0.35;
              const phaseOffset = -Number((((idx * 0.61) % durSec) + 0.15).toFixed(2));
              const streamCls = isHighlighted
                ? 'topo-edge-stream-fast'
                : isCrit
                  ? 'topo-edge-stream-crit'
                  : 'topo-edge-stream';
              const packetCount = isHighlighted || isCrit ? 2 : 1;

              return (
                <g key={`${key}-${idx}`} style={{ opacity }} className="transition-opacity duration-200">
                  {/* Bagliore soffuso sotto il collegamento quando è selezionato o in allarme */}
                  {(isHighlighted || isCrit) && !isDimmed && (
                    <path
                      d={d}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={isHighlighted ? 5.5 : 4}
                      strokeOpacity={isHighlighted ? 0.22 : 0.16}
                      strokeLinecap="round"
                    />
                  )}

                  {/* Cavo base Bézier */}
                  <path
                    id={pathId}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={baseWidth}
                    strokeOpacity={isOffline ? 0.55 : isHighlighted ? 0.72 : 0.42}
                    strokeDasharray={isOffline ? '5 5' : undefined}
                    strokeLinecap="round"
                  />

                  {/* Scia luminosa scorrevole lungo la curva */}
                  {showFlow && (
                    <path
                      d={d}
                      pathLength={100}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={isHighlighted ? 2.6 : isIssue ? 2.2 : 1.9}
                      strokeOpacity={isHighlighted ? 0.95 : 0.78}
                      strokeLinecap="round"
                      className={streamCls}
                      style={{ animationDelay: `${phaseOffset}s` }}
                    />
                  )}

                  {/* Pacchetti luminosi (sfere con alone) che viaggiano lungo la curva Bézier */}
                  {showFlow &&
                    Array.from({ length: packetCount }, (_, pIdx) => {
                      const begin = `${(phaseOffset - (pIdx * durSec) / packetCount).toFixed(2)}s`;
                      const dur = `${durSec.toFixed(2)}s`;
                      const rHalo = isHighlighted ? 5.5 : isCrit ? 5 : 4.2;
                      const rCore = isHighlighted ? 2.5 : isCrit ? 2.2 : 1.9;
                      return (
                        <g key={pIdx}>
                          <circle
                            r={rHalo}
                            fill={stroke}
                            fillOpacity={isHighlighted ? 0.44 : 0.34}
                            filter={`url(#topo-glow-${svgUid})`}
                          >
                            <animateMotion dur={dur} begin={begin} repeatCount="indefinite" rotate="auto">
                              <mpath href={`#${pathId}`} />
                            </animateMotion>
                          </circle>
                          <circle r={rCore} stroke={stroke} strokeWidth={0.9} className="topo-packet-core">
                            <animateMotion dur={dur} begin={begin} repeatCount="indefinite" rotate="auto">
                              <mpath href={`#${pathId}`} />
                            </animateMotion>
                          </circle>
                        </g>
                      );
                    })}

                  {/* Connettori alle estremità */}
                  <circle cx={x1} cy={y1} r={isHighlighted ? 3.5 : 2.6} fill={stroke} />
                  <circle cx={x2} cy={y2} r={isHighlighted ? 3.5 : 2.6} fill={stroke} />
                </g>
              );
            })}
          </svg>

          {/* Nodi interattivi */}
          {layout.cols.flatMap((col) =>
            col.nodes.map((node) => {
              const p = layout.pos.get(node.id);
              if (!p) return null;
              const Icon = node.icon;
              const isSelected = activeId === node.id;
              const isRelated = connected ? connected.nodes.has(node.id) : false;
              const isDimmed = Boolean(connected && focusMode && !isRelated);
              const isCrit = node.status === 'critical';
              const isWarn = node.status === 'warning';
              const isOff = node.status === 'offline';
              const borderCls = isSelected
                ? 'border-[#3b82f6] ring-2 ring-[#3b82f6]/45 shadow-[0_0_28px_-4px_rgb(59_130_246/0.65)] scale-[1.02]'
                : isCrit
                  ? 'border-crit/45 hover:border-crit hover:shadow-[0_8px_22px_-10px_rgb(242_84_73/0.45)]'
                  : isWarn
                    ? 'border-warn/45 hover:border-warn hover:shadow-[0_8px_22px_-10px_rgb(245_158_11/0.4)]'
                    : 'border-line/85 hover:border-accent/55 hover:shadow-[0_8px_24px_-12px_rgb(59_130_246/0.45)]';
              const iconTone = ACCENT_ICON[node.accent || 'blue'] || ACCENT_ICON.blue;

              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => setSelectedId((cur) => (cur === node.id ? null : node.id))}
                  aria-pressed={isSelected}
                  style={{ left: p.x, top: p.y, width: p.w, height: p.h }}
                  className={`absolute flex items-center gap-2.5 rounded-2xl border bg-surface/95 px-3 text-left transition duration-200 ${borderCls} ${
                    isDimmed ? 'opacity-25 hover:opacity-75' : 'opacity-100'
                  }`}
                >
                  {Icon && (
                    <span
                      className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl border ${iconTone}`}
                      aria-hidden="true"
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-fg">{node.title}</span>
                      {node.badge && (
                        <span className="shrink-0 rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-muted">
                          {node.badge}
                        </span>
                      )}
                    </div>
                    {node.subtitle && <div className="truncate text-[11px] text-muted">{node.subtitle}</div>}
                    {node.meta && (
                      <div className="truncate font-mono text-[10px] text-faint">{node.meta}</div>
                    )}
                  </div>
                  {typeof node.ring === 'number' ? (
                    <RingGauge
                      value={node.ring}
                      size={34}
                      stroke={3}
                      warn={node.ringWarn}
                      crit={node.ringCrit}
                      invert={node.ringInvert}
                    />
                  ) : (
                    <StatusDot status={node.status} size="h-2 w-2" pulse={isCrit || isOff} />
                  )}
                  {(isCrit || isWarn) && (
                    <span
                      className={`absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full border border-surface shadow ${
                        isCrit ? 'bg-[#dc2626] text-white' : 'bg-warn text-black'
                      }`}
                      aria-hidden="true"
                    >
                      <AlertTriangle className="h-3 w-3" />
                    </span>
                  )}
                </button>
              );
            }),
          )}
        </div>

        {/* Suggerimento discreto quando nulla è selezionato */}
        {!selectedNode && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-line bg-surface/90 px-3.5 py-1 text-[11px] text-muted shadow backdrop-blur">
            Clicca un nodo per mettere a fuoco il percorso e vedere i dettagli · Trascina per spostare
          </div>
        )}
      </div>

      {/* Barra ispettore rapida per il nodo selezionato (stile Screenshot 1) */}
      {selectedNode && (
        <div className="flex flex-wrap items-center gap-4 border-t border-line bg-surface px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            {selectedNode.icon && (
              <span
                className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl border ${
                  ACCENT_ICON[selectedNode.accent || 'blue'] || ACCENT_ICON.blue
                }`}
                aria-hidden="true"
              >
                <selectedNode.icon className="h-4 w-4" />
              </span>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-semibold">{selectedNode.title}</span>
                <StatusBadge status={selectedNode.status} />
              </div>
              {selectedNode.subtitle && (
                <p className="truncate text-xs text-muted">{selectedNode.subtitle}</p>
              )}
            </div>
          </div>

          {selectedNode.details && selectedNode.details.length > 0 && (
            <div className="flex flex-1 flex-wrap items-center gap-x-5 gap-y-1.5">
              {selectedNode.details.map((item) => (
                <div key={item.label} className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-faint">{item.label}</div>
                  <div className="truncate font-mono text-xs text-fg">{item.value}</div>
                </div>
              ))}
            </div>
          )}

          <div className="ml-auto flex items-center gap-2">
            {selectedNode.copyText && (
              <button
                type="button"
                className="btn-ghost py-1.5 text-xs"
                onClick={() => copyValue(selectedNode.copyText)}
              >
                {copied ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copiato' : selectedNode.copyLabel || 'Copia seriale'}
              </button>
            )}
            {selectedNode.link && (
              <Link to={selectedNode.link} className="btn-primary py-1.5 text-xs">
                {selectedNode.linkLabel || 'Apri dettagli'} <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            )}
            <button
              type="button"
              className="btn-ghost px-2 py-1.5"
              onClick={() => setSelectedId(null)}
              aria-label="Chiudi dettagli nodo"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
