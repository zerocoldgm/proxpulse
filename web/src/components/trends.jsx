import { useState } from 'react';
import { LineChart, Table2 } from 'lucide-react';
import { bytes } from '../format.js';
import { Card, CardHeader, ScrollX, Segmented } from './ui.jsx';
import { Loading, useApi } from '../useApi.jsx';
import {
  TrendChart,
  describeCpu,
  describeRam,
  describeSpace,
  describeTemp,
  describeWear,
} from './charts.jsx';

const DAY = 24 * 3600 * 1000;
/** @type {[string, string][]} */
const RANGES = [
  ['14d', '14 giorni'],
  ['1y', '1 anno'],
];

function statsSummary(points, unit) {
  const vals = points.map((p) => p[1]);
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  const peak = Math.max(...vals);
  const low = Math.min(...vals);
  return `Media ${avg.toFixed(0)}${unit} · picco ${peak.toFixed(0)}${unit} · min ${low.toFixed(0)}${unit}`;
}

/** Testo della previsione o sintesi statistica di una serie. */
export function forecastText(s) {
  const f = s.forecast;
  if (s.kind === 'cpu' || s.kind === 'ram') return statsSummary(s.points, '%');
  if (s.kind === 'temp') return statsSummary(s.points, '°C');
  if (s.kind === 'wear') {
    if (!f) return 'Andamento disponibile dopo 30 giorni di storico';
    if (f.perMonth >= -0.05) return 'Usura stabile';
    return `Consumo ~${Math.abs(f.perMonth).toFixed(1)}% al mese${f.monthsLeft !== null ? ` · esaurimento stimato tra ${f.monthsLeft} mesi` : ''}`;
  }
  if (!f) return 'Previsione disponibile dopo 2 giorni di storico';
  if (f.daysToFull === null || f.perDay <= 0) return 'Stabile o in calo';
  const rate = `+${bytes(f.perDay)} al giorno`;
  return f.daysToFull <= 365 ? `${rate} · pieno tra ~${f.daysToFull} giorni` : rate;
}

/** Proiezione tratteggiata: dove arriva la linea al ritmo attuale (fino al 100%). */
function projection(s, range) {
  const f = s.forecast;
  if (s.kind !== 'space' || !f || f.perDay <= 0) return null;
  const [t, pct] = s.points.at(-1);
  const pctPerDay = (f.perDay / f.total) * 100;
  const days = Math.min(range === '1y' ? 60 : 7, (100 - pct) / pctPerDay);
  return [t + days * DAY, Math.min(100, pct + pctPerDay * days)];
}

function SeriesChart({ s, range, thresholds }) {
  const last = s.points.at(-1);
  const urgent =
    (s.kind === 'space' &&
      s.forecast?.daysToFull !== null &&
      s.forecast?.daysToFull <= thresholds.forecastDays) ||
    (s.kind === 'temp' && last[1] >= (thresholds.diskTempWarn ?? 55));

  let lines = [];
  let unit = '%';
  let max = 100;
  let describe = describeSpace;
  let currentLabel = `${last[1].toFixed(0)}%`;
  let ariaSubject = 'andamento nel tempo';

  if (s.kind === 'space') {
    lines = [{ value: thresholds.storageWarn, label: `attenzione ${thresholds.storageWarn}%` }];
    describe = describeSpace;
    ariaSubject = 'spazio occupato nel tempo';
  } else if (s.kind === 'wear') {
    lines = [{ value: thresholds.wearoutWarn, label: `usurato ${thresholds.wearoutWarn}%` }];
    describe = describeWear;
    currentLabel = `${last[1]}% vita`;
    ariaSubject = 'vita residua nel tempo';
  } else if (s.kind === 'cpu') {
    lines = [{ value: 85, label: 'carico alto 85%' }];
    describe = describeCpu;
    ariaSubject = 'utilizzo CPU nel tempo';
  } else if (s.kind === 'ram') {
    lines = [{ value: 85, label: 'RAM alta 85%' }];
    describe = describeRam;
    ariaSubject = 'utilizzo RAM nel tempo';
  } else if (s.kind === 'temp') {
    const warn = thresholds.diskTempWarn ?? 55;
    unit = '°C';
    max = Math.max(80, Math.ceil((Math.max(warn, ...s.points.map((p) => p[1])) + 10) / 10) * 10);
    lines = [{ value: warn, label: `soglia ${warn}°C` }];
    describe = describeTemp;
    currentLabel = `${last[1]}°C`;
    ariaSubject = 'temperatura massima dischi nel tempo';
  }

  return (
    <div className="min-w-0 rounded-xl border border-line bg-surface-2/40 p-4">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h3 className="truncate text-sm font-medium" title={s.label}>
          {s.label}
        </h3>
        <span className={`shrink-0 font-mono text-sm font-semibold ${urgent ? 'text-warn' : ''}`}>
          {currentLabel}
        </span>
      </div>
      <p className={`mb-2 text-xs ${urgent ? 'text-warn' : 'text-muted'}`}>{forecastText(s)}</p>
      <TrendChart
        points={s.points}
        projection={projection(s, range)}
        thresholds={lines}
        hourly={range === '14d'}
        unit={unit}
        max={max}
        describe={describe}
        label={`${s.label}: ${ariaSubject}`}
      />
    </div>
  );
}

function SeriesTable({ series }) {
  return (
    <ScrollX label="Andamento in tabella">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-faint">
            <th className="px-5 py-2.5 font-medium">Serie</th>
            <th className="px-3 py-2.5 text-right font-medium">Attuale</th>
            <th className="px-3 py-2.5 text-right font-medium">Inizio periodo</th>
            <th className="px-5 py-2.5 font-medium">Andamento</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/70">
          {series.map((s) => {
            const fmt = (p) =>
              s.kind === 'space'
                ? `${p[1].toFixed(1)}% (${bytes(p[2])})`
                : s.kind === 'temp'
                  ? `${p[1]}°C`
                  : `${p[1]}%`;
            return (
              <tr key={s.key}>
                <td className="px-5 py-2.5">{s.label}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{fmt(s.points.at(-1))}</td>
                <td className="px-3 py-2.5 text-right tabular-nums text-muted">{fmt(s.points[0])}</td>
                <td className="px-5 py-2.5 text-muted">{forecastText(s)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollX>
  );
}

/** Scheda "Andamento e previsioni": grafici di spazio, CPU/RAM nodi, temperatura dischi e usura SSD. */
export function TrendsCard({ serverId }) {
  const [range, setRange] = useState('14d');
  const [table, setTable] = useState(false);
  const { data, error } = useApi(`/servers/${serverId}/metrics?range=${range}`, { refreshMs: 5 * 60 * 1000 });

  const series = data?.series.filter((s) => s.points.length > 1) || [];
  const space = series.filter((s) => s.kind === 'space');
  const compute = series.filter((s) => s.kind === 'cpu' || s.kind === 'ram');
  const temp = series.filter((s) => s.kind === 'temp');
  const wear = series.filter((s) => s.kind === 'wear');

  return (
    <Card>
      <CardHeader
        icon={LineChart}
        title="Andamento e previsioni"
        subtitle="Spazio storage, carico CPU/RAM, temperatura dischi e usura SSD nel tempo"
        right={
          <div className="flex items-center gap-1">
            <Segmented label="Periodo" value={range} onChange={setRange} options={RANGES} />
            <button
              onClick={() => setTable(!table)}
              className={`ml-1 rounded-lg px-2.5 py-1 text-xs ${table ? 'bg-surface-3 text-fg' : 'text-muted hover:text-fg'}`}
              aria-pressed={table}
              title="Mostra i valori in tabella"
            >
              <Table2 className="inline h-3.5 w-3.5" /> Tabella
            </button>
          </div>
        }
      />
      {!data ? (
        <Loading error={error} className="px-5 py-5" />
      ) : !series.length ? (
        <p className="px-5 py-5 text-sm text-muted">
          Lo storico si costruisce da solo: i grafici di risorse, temperatura e spazio compaiono dopo qualche
          ora, le previsioni di riempimento dopo 2 giorni.
        </p>
      ) : table ? (
        <SeriesTable series={series} />
      ) : (
        <div className="space-y-5 p-5">
          {space.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-medium uppercase tracking-wider text-faint">
                Spazio storage e pool ZFS
              </h3>
              <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {space.map((s) => (
                  <SeriesChart key={s.key} s={s} range={range} thresholds={data.thresholds} />
                ))}
              </div>
            </div>
          )}
          {compute.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-medium uppercase tracking-wider text-faint">
                Carico nodi (CPU & RAM)
              </h3>
              <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {compute.map((s) => (
                  <SeriesChart key={s.key} s={s} range={range} thresholds={data.thresholds} />
                ))}
              </div>
            </div>
          )}
          {temp.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-medium uppercase tracking-wider text-faint">
                Temperatura massima dischi (°C)
              </h3>
              <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {temp.map((s) => (
                  <SeriesChart key={s.key} s={s} range={range} thresholds={data.thresholds} />
                ))}
              </div>
            </div>
          )}
          {wear.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-medium uppercase tracking-wider text-faint">
                Vita residua degli SSD
              </h3>
              <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {wear.map((s) => (
                  <SeriesChart key={s.key} s={s} range={range} thresholds={data.thresholds} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
