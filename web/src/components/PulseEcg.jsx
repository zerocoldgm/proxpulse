import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowUpRight, HeartPulse } from 'lucide-react';
import { StatusBadge, StatusDot } from './ui.jsx';
import { groupBySite } from '../sites.js';
import { computeHealthScore } from '../../../shared/health.js';

// Tracciato ECG ripetibile (2 cicli identici di larghezza 160px ciascuno => scorrimento infinito perfetto!)
const ECG_BEAT =
  'M 0 32 L 26 32 L 34 26 L 42 32 L 54 32 L 60 39 L 68 7 L 76 54 L 83 32 L 96 32 L 108 22 L 122 32 L 160 32';
const ECG_DOUBLE =
  ECG_BEAT +
  ' L 186 32 L 194 26 L 202 32 L 214 32 L 220 39 L 228 7 L 236 54 L 243 32 L 256 32 L 268 22 L 282 32 L 320 32';
const ECG_FLATLINE = 'M 0 32 L 320 32';

const WAVE_TONE = {
  ok: { stroke: '#22c55e', glow: 'rgb(34 197 94 / 0.55)', label: 'Ritmo regolare' },
  warning: { stroke: '#f59e0b', glow: 'rgb(245 158 11 / 0.55)', label: 'Battito accelerato' },
  critical: { stroke: '#f25449', glow: 'rgb(242 84 73 / 0.7)', label: 'Allarme critico' },
  offline: { stroke: '#f25449', glow: 'rgb(242 84 73 / 0.65)', label: 'LINEA PIATTA · OFFLINE' },
  pending: { stroke: '#64748b', glow: 'rgb(100 116 139 / 0.35)', label: 'In ascolto' },
};

/** Singola traccia ECG live in SVG + CSS (zero carico JS, rispetta prefers-reduced-motion). */
function EcgWaveform({ status, bpm, reducedMotion }) {
  const rawUid = useId();
  const uid = useMemo(() => rawUid.replace(/[^a-zA-Z0-9_-]/g, ''), [rawUid]);
  const tone = WAVE_TONE[status] || WAVE_TONE.ok;
  const isFlat = status === 'offline';
  const durSec = status === 'critical' ? 1.15 : status === 'warning' ? 1.65 : 2.35;

  return (
    <div className="topo-canvas relative h-16 w-full overflow-hidden rounded-xl border border-line/80">
      <svg viewBox="0 0 160 64" preserveAspectRatio="none" className="h-full w-full" aria-hidden="true">
        <defs>
          <linearGradient id={`ecg-fade-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="white" stopOpacity="0.12" />
            <stop offset="70%" stopColor="white" stopOpacity="0.9" />
            <stop offset="100%" stopColor="white" stopOpacity="1" />
          </linearGradient>
          <mask id={`ecg-mask-${uid}`}>
            <rect x="0" y="0" width="160" height="64" fill={`url(#ecg-fade-${uid})`} />
          </mask>
        </defs>

        {/* Linea centrale di riferimento */}
        <line
          x1="0"
          y1="32"
          x2="160"
          y2="32"
          stroke="var(--color-line-strong)"
          strokeOpacity="0.35"
          strokeDasharray="2 4"
        />

        <g mask={`url(#ecg-mask-${uid})`}>
          <g
            className={!reducedMotion && !isFlat ? 'ecg-scroll' : undefined}
            style={!reducedMotion && !isFlat ? { animationDuration: `${durSec}s` } : undefined}
          >
            {/* Alone fosforoso morbido */}
            <path
              d={isFlat ? ECG_FLATLINE : ECG_DOUBLE}
              fill="none"
              stroke={tone.stroke}
              strokeWidth="4.5"
              strokeOpacity="0.24"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Onda nitida principale */}
            <path
              d={isFlat ? ECG_FLATLINE : ECG_DOUBLE}
              fill="none"
              stroke={tone.stroke}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </g>

        {/* Puntino luminoso sul bordo destro (testina oscilloscopio) */}
        <circle cx="156" cy="32" r="3" fill={tone.stroke} />
      </svg>

      {/* Indicatore BPM / stato in sovraimpressione */}
      <div className="pointer-events-none absolute right-2 top-1.5 flex items-center gap-1.5 rounded-md bg-surface/85 px-2 py-0.5 font-mono text-[10px] font-bold backdrop-blur">
        <span style={{ color: tone.stroke }}>{isFlat ? '0 BPM' : `${bpm} BPM`}</span>
      </div>
      <div className="pointer-events-none absolute bottom-1 left-2 font-mono text-[9px] font-semibold text-muted">
        {tone.label}
      </div>
    </div>
  );
}

/**
 * ProxPulse ECG Live: monitor cardiaco / oscilloscopio in tempo reale per ogni sede e server.
 * Onda verde = tutto sano · Ambra = avviso · Rossa rapida = critico · Linea piatta = offline.
 *
 * @param {{ overview: any }} props
 */
export function PulseEcgBoard({ overview }) {
  const [reducedMotion, setReducedMotion] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const servers = overview?.servers || [];
  const thresholds = overview?.thresholds || {};
  const sites = groupBySite(servers);

  return (
    <section aria-label="ProxPulse ECG Live" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 py-3.5">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-xl border border-ok/35 bg-ok/15 text-ok">
            <HeartPulse className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-fg">ProxPulse ECG · Battito Cardiaco Live</h2>
            <p className="text-xs text-muted">
              Ritmo verde regolare = sano · Ambra = avviso · Rosso rapido = critico · Linea piatta = offline
            </p>
          </div>
        </div>
        <div className="inline-flex items-center gap-2 rounded-full border border-line bg-surface-2 px-3 py-1 font-mono text-xs text-muted">
          <Activity className="h-3.5 w-3.5 text-ok" />
          <span>{sites.length} sedi monitorate</span>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {sites.map((g) => {
          const siteHealth = computeHealthScore(g.servers, thresholds);
          const avgCpu = (() => {
            const vals = g.servers
              .flatMap((s) => s.nodes || [])
              .filter((n) => n.online && typeof n.cpu === 'number')
              .map((n) => n.cpu * 100);
            return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
          })();
          const siteBpm =
            g.status === 'offline'
              ? 0
              : g.status === 'critical'
                ? Math.min(160, 128 + Math.round(avgCpu * 0.3))
                : g.status === 'warning'
                  ? Math.min(120, 96 + Math.round(avgCpu * 0.25))
                  : Math.min(92, 66 + Math.round(avgCpu * 0.28));

          return (
            <div
              key={g.name}
              className={`card overflow-hidden ${
                g.status === 'critical' || g.status === 'offline'
                  ? 'border-crit/45'
                  : g.status === 'warning'
                    ? 'border-warn/40'
                    : ''
              }`}
            >
              <div className="flex items-center justify-between gap-3 border-b border-line bg-surface-2/50 px-5 py-3.5">
                <Link
                  to={`/sites/${encodeURIComponent(g.name)}`}
                  className="flex min-w-0 items-center gap-2.5 hover:text-accent-text"
                >
                  <StatusDot
                    status={g.status}
                    size="h-2.5 w-2.5"
                    pulse={g.status === 'critical' || g.status === 'offline'}
                  />
                  <h3 className="truncate text-base font-bold">{g.name}</h3>
                  <ArrowUpRight className="h-3.5 w-3.5 text-faint" />
                </Link>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-muted">
                    Salute {siteHealth.score}/100
                  </span>
                  <StatusBadge status={g.status} />
                </div>
              </div>

              <div className="space-y-3 p-4">
                {/* Traccia ECG della sede */}
                <EcgWaveform status={g.status} bpm={siteBpm} reducedMotion={reducedMotion} />

                {/* Micro battito dei singoli server nella sede */}
                <div className="grid gap-2 sm:grid-cols-2">
                  {g.servers.map((s) => {
                    const srvCpu = (() => {
                      const vals = (s.nodes || [])
                        .filter((n) => n.online && typeof n.cpu === 'number')
                        .map((n) => n.cpu * 100);
                      return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
                    })();
                    const st = s.reachable ? s.status : 'offline';
                    const bpm =
                      st === 'offline'
                        ? 0
                        : st === 'critical'
                          ? 136
                          : st === 'warning'
                            ? 102
                            : 68 + Math.round(srvCpu * 0.25);

                    return (
                      <Link
                        key={s.id}
                        to={`/servers/${s.id}`}
                        className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/40 px-3 py-2 text-xs transition hover:border-accent/45 hover:bg-surface-2"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <StatusDot
                            status={st}
                            size="h-2 w-2"
                            pulse={st === 'critical' || st === 'offline'}
                          />
                          <span className="truncate font-semibold text-fg">{s.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-muted">
                          {st === 'offline' ? 'FLATLINE' : `${bpm} BPM`}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
