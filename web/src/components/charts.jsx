import { useEffect, useRef, useState } from 'react';
import { bytes } from '../format.js';

/**
 * Grafico a linea di una serie in percentuale (0-100): spazio occupato o vita residua di un SSD.
 * Linea 2px con un velo d'area, soglie come linee sottili, previsione tratteggiata,
 * mirino e dettaglio al passaggio del mouse (o del dito).
 */
const H = 150;
const PAD = { top: 10, right: 10, bottom: 22, left: 34 };
const DAY = 24 * 3600 * 1000;

/** @returns {[import('react').RefObject<HTMLDivElement | null>, number]} ref da mettere sull'elemento e sua larghezza */
function useWidth() {
  const ref = useRef(/** @type {HTMLDivElement | null} */ (null));
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

const dateLabel = (t, long) =>
  new Date(t).toLocaleDateString(
    'it-IT',
    long ? { day: '2-digit', month: 'short' } : { day: '2-digit', month: '2-digit' },
  );
const fullDate = (t, hourly) =>
  new Date(t).toLocaleString(
    'it-IT',
    hourly ? { dateStyle: 'short', timeStyle: 'short' } : { dateStyle: 'medium' },
  );

/** Indice del punto con il tempo più vicino a `t` (i punti sono in ordine). */
function nearest(points, t) {
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] < t) lo = mid;
    else hi = mid;
  }
  return Math.abs(points[lo][0] - t) <= Math.abs(points[hi][0] - t) ? lo : hi;
}

/** Ultimo punto di una serie (mai vuota). */
const lastOf = (/** @type {number[][]} */ points) => points[points.length - 1];

/** Etichetta della soglia sotto la riga quando la serie, sul bordo destro, le passa appena sopra. */
function labelBelow(points, projection, value) {
  const end = projection ? projection[1] : lastOf(points)[1];
  return end >= value && end - value < 16;
}

/**
 * Grafico di una serie nel tempo, con soglie, proiezione tratteggiata e dettaglio al passaggio.
 * @param {object} props
 * @param {number[][]} props.points  [[ms, valore, ...extra]], almeno un punto
 * @param {number[] | null} [props.projection]  [msFine, valore]
 * @param {{ value: number, label: string }[]} [props.thresholds]
 * @param {(point: number[]) => string} props.describe  testo del dettaglio di un punto
 * @param {boolean} [props.hourly]
 * @param {string} [props.unit]  unità asse Y (default "%")
 * @param {number} [props.max]   massimo asse Y (default 100)
 * @param {string} props.label
 */
export function TrendChart({
  points,
  projection,
  thresholds = [],
  describe,
  hourly,
  unit = '%',
  max = 100,
  label,
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(/** @type {number[] | null} */ (null));
  const w = Math.max(width, 200);
  const innerW = w - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const t0 = points[0][0];
  const tLast = lastOf(points)[0];
  const t1 = projection ? projection[0] : Math.max(tLast, t0 + 1);
  const x = (t) => PAD.left + ((t - t0) / (t1 - t0 || 1)) * innerW;
  const y = (v) => PAD.top + (1 - Math.max(0, Math.min(max, v)) / max) * innerH;
  const yTicks = [0, Math.round(max / 2), max];

  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
  const area = `${line}L${x(tLast).toFixed(1)},${y(0)}L${x(t0).toFixed(1)},${y(0)}Z`;
  const ticks = Array.from({ length: 4 }, (_, i) => t0 + ((t1 - t0) * i) / 3);
  const longRange = t1 - t0 > 60 * DAY;

  const onMove = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left;
    const t = t0 + ((px - PAD.left) / innerW) * (t1 - t0);
    setHover(points[nearest(points, Math.min(t, tLast))]);
  };
  const hx = hover ? x(hover[0]) : 0;

  return (
    <div ref={ref} className="relative select-none">
      {width > 0 && (
        <svg
          width={w}
          height={H}
          role="img"
          aria-label={label}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          className="block touch-none"
        >
          {yTicks.map((v) => (
            <g key={v}>
              <line
                x1={PAD.left}
                x2={w - PAD.right}
                y1={y(v)}
                y2={y(v)}
                className="stroke-line"
                strokeWidth="1"
              />
              <text
                x={PAD.left - 6}
                y={y(v) + 3}
                textAnchor="end"
                className="fill-faint text-[10px] tabular-nums"
              >
                {v}
                {unit}
              </text>
            </g>
          ))}
          {thresholds.map((th) => (
            <g key={th.label}>
              <line
                x1={PAD.left}
                x2={w - PAD.right}
                y1={y(th.value)}
                y2={y(th.value)}
                className="stroke-line-strong"
                strokeWidth="1"
              />
              <text
                x={w - PAD.right}
                y={labelBelow(points, projection, th.value) ? y(th.value) + 11 : y(th.value) - 3}
                textAnchor="end"
                className="fill-faint text-[10px]"
              >
                {th.label}
              </text>
            </g>
          ))}
          {ticks.map((t, i) => (
            <text
              key={t}
              x={x(t)}
              y={H - 6}
              textAnchor={i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'}
              className="fill-faint text-[10px] tabular-nums"
            >
              {dateLabel(t, longRange)}
            </text>
          ))}
          <path d={area} className="fill-accent/10" />
          {projection && (
            <line
              x1={x(tLast)}
              y1={y(lastOf(points)[1])}
              x2={x(projection[0])}
              y2={y(projection[1])}
              className="stroke-accent"
              strokeOpacity="0.7"
              strokeWidth="2"
              strokeDasharray="5 4"
              strokeLinecap="round"
            />
          )}
          <path
            d={line}
            fill="none"
            className="stroke-accent"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {hover && (
            <g pointerEvents="none">
              <line
                x1={hx}
                x2={hx}
                y1={PAD.top}
                y2={PAD.top + innerH}
                className="stroke-muted"
                strokeWidth="1"
              />
              <circle cx={hx} cy={y(hover[1])} r="5" className="fill-accent stroke-surface" strokeWidth="2" />
            </g>
          )}
        </svg>
      )}
      {hover && (
        <div
          className="pointer-events-none absolute top-0 z-10 rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs shadow-lg"
          style={{ left: Math.min(Math.max(hx - 70, 0), w - 150), width: 150 }}
        >
          <p className="text-faint">{fullDate(hover[0], hourly)}</p>
          <p className="font-medium tabular-nums">{describe(hover)}</p>
        </div>
      )}
    </div>
  );
}

/** Dettaglio di un punto di spazio: percentuale, usato e totale. */
export const describeSpace = (p) => `${p[1].toFixed(1)}% · ${bytes(p[2])} di ${bytes(p[3])}`;
export const describeWear = (p) => `${p[1]}% di vita residua`;
export const describeCpu = (p) => `CPU ${p[1]}%`;
export const describeRam = (p) => `RAM ${p[1]}%`;
export const describeTemp = (p) => `${p[1]}°C (picco dischi)`;
