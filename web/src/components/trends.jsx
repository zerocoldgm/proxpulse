import { useCallback, useEffect, useState } from 'react';
import { LineChart, Table2 } from 'lucide-react';
import { api } from '../api.js';
import { bytes } from '../format.js';
import { Card, CardHeader } from './ui.jsx';
import { TrendChart, describeSpace, describeWear } from './charts.jsx';

const DAY = 24 * 3600 * 1000;
const RANGES = [
  ['14d', '14 giorni'],
  ['1y', '1 anno'],
];

/** Testo della previsione di una serie. */
export function forecastText(s) {
  const f = s.forecast;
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
    s.kind === 'space' &&
    s.forecast?.daysToFull !== null &&
    s.forecast?.daysToFull <= thresholds.forecastDays;
  const lines =
    s.kind === 'space'
      ? [{ value: thresholds.storageWarn, label: `attenzione ${thresholds.storageWarn}%` }]
      : [{ value: thresholds.wearoutWarn, label: `usurato ${thresholds.wearoutWarn}%` }];
  return (
    <div className="rounded-xl border border-line bg-surface-2/40 p-4">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h4 className="truncate text-sm font-medium" title={s.label}>
          {s.label}
        </h4>
        <span className="shrink-0 text-sm font-semibold">
          {s.kind === 'space' ? `${last[1].toFixed(0)}%` : `${last[1]}% vita`}
        </span>
      </div>
      <p className={`mb-2 text-xs ${urgent ? 'text-warn' : 'text-muted'}`}>{forecastText(s)}</p>
      <TrendChart
        points={s.points}
        projection={projection(s, range)}
        thresholds={lines}
        hourly={range === '14d'}
        describe={s.kind === 'space' ? describeSpace : describeWear}
        label={`${s.label}: ${s.kind === 'space' ? 'spazio occupato' : 'vita residua'} nel tempo`}
      />
    </div>
  );
}

function SeriesTable({ series }) {
  return (
    <div className="overflow-x-auto">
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
            const fmt = (p) => (s.kind === 'space' ? `${p[1].toFixed(1)}% (${bytes(p[2])})` : `${p[1]}%`);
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
    </div>
  );
}

/** Scheda "Andamento e previsioni": grafici dello spazio e dell'usura degli SSD. */
export function TrendsCard({ serverId }) {
  const [range, setRange] = useState('14d');
  const [data, setData] = useState(null);
  const [table, setTable] = useState(false);
  const load = useCallback(
    () =>
      api
        .get(`/servers/${serverId}/metrics?range=${range}`)
        .then(setData)
        .catch(() => {}),
    [serverId, range],
  );
  useEffect(() => {
    load();
    const timer = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [load]);

  const series = data?.series.filter((s) => s.points.length > 1) || [];
  const space = series.filter((s) => s.kind === 'space');
  const wear = series.filter((s) => s.kind === 'wear');

  return (
    <Card>
      <CardHeader
        icon={LineChart}
        title="Andamento e previsioni"
        subtitle="Spazio occupato e usura degli SSD nel tempo; tratteggiata la proiezione al ritmo attuale"
        right={
          <div className="flex items-center gap-1">
            {RANGES.map(([value, label]) => (
              <button
                key={value}
                onClick={() => setRange(value)}
                className={`rounded-lg px-2.5 py-1 text-xs ${range === value ? 'bg-surface-3 text-fg' : 'text-muted hover:text-fg'}`}
                aria-pressed={range === value}
              >
                {label}
              </button>
            ))}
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
        <p className="px-5 py-5 text-sm text-muted">Caricamento…</p>
      ) : !series.length ? (
        <p className="px-5 py-5 text-sm text-muted">
          Lo storico si costruisce da solo: i grafici compaiono dopo qualche ora, le previsioni di riempimento
          dopo 2 giorni.
        </p>
      ) : table ? (
        <SeriesTable series={series} />
      ) : (
        <div className="space-y-5 p-5">
          {space.length > 0 && (
            <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {space.map((s) => (
                <SeriesChart key={s.key} s={s} range={range} thresholds={data.thresholds} />
              ))}
            </div>
          )}
          {wear.length > 0 && (
            <>
              <h4 className="text-xs font-medium uppercase tracking-wider text-faint">
                Vita residua degli SSD
              </h4>
              <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {wear.map((s) => (
                  <SeriesChart key={s.key} s={s} range={range} thresholds={data.thresholds} />
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
