import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowUpRight, Database, HardDrive, MapPin, Radio, Server } from 'lucide-react';
import { RingGauge, StatusBadge, StatusDot } from './ui.jsx';
import { groupBySite } from '../sites.js';
import { computeHealthScore, diskStatus, hwDriveStatus, poolStatus } from '../../../shared/health.js';

const PINS_KEY = 'pp_site_geo_pins';

/** Coordinate reali (lat, lon) delle principali città italiane per posizionamento automatico delle sedi. */
const ITALY_CITIES = [
  { name: 'Milano', lat: 45.464, lon: 9.19 },
  { name: 'Roma', lat: 41.902, lon: 12.496 },
  { name: 'Napoli', lat: 40.852, lon: 14.268 },
  { name: 'Torino', lat: 45.07, lon: 7.687 },
  { name: 'Bologna', lat: 44.495, lon: 11.343 },
  { name: 'Firenze', lat: 43.77, lon: 11.256 },
  { name: 'Venezia', lat: 45.441, lon: 12.316 },
  { name: 'Genova', lat: 44.406, lon: 8.946 },
  { name: 'Verona', lat: 45.438, lon: 10.992 },
  { name: 'Padova', lat: 45.406, lon: 11.877 },
  { name: 'Brescia', lat: 45.542, lon: 10.212 },
  { name: 'Bergamo', lat: 45.698, lon: 9.677 },
  { name: 'Monza', lat: 45.585, lon: 9.274 },
  { name: 'Como', lat: 45.808, lon: 9.085 },
  { name: 'Varese', lat: 45.821, lon: 8.826 },
  { name: 'Novara', lat: 45.447, lon: 8.622 },
  { name: 'Trieste', lat: 45.65, lon: 13.777 },
  { name: 'Udine', lat: 46.071, lon: 13.235 },
  { name: 'Treviso', lat: 45.667, lon: 12.243 },
  { name: 'Vicenza', lat: 45.545, lon: 11.535 },
  { name: 'Trento', lat: 46.075, lon: 11.122 },
  { name: 'Bolzano', lat: 46.498, lon: 11.355 },
  { name: 'Aosta', lat: 45.737, lon: 7.315 },
  { name: 'Parma', lat: 44.801, lon: 10.328 },
  { name: 'Modena', lat: 44.647, lon: 10.925 },
  { name: 'Reggio Emilia', lat: 44.699, lon: 10.631 },
  { name: 'Ferrara', lat: 44.838, lon: 11.62 },
  { name: 'Ravenna', lat: 44.418, lon: 12.203 },
  { name: 'Rimini', lat: 44.068, lon: 12.569 },
  { name: 'Pisa', lat: 43.723, lon: 10.402 },
  { name: 'Livorno', lat: 43.548, lon: 10.311 },
  { name: 'Lucca', lat: 43.843, lon: 10.503 },
  { name: 'Siena', lat: 43.319, lon: 11.331 },
  { name: 'Perugia', lat: 43.111, lon: 12.391 },
  { name: 'Ancona', lat: 43.616, lon: 13.519 },
  { name: 'Pescara', lat: 42.462, lon: 14.216 },
  { name: 'Latina', lat: 41.468, lon: 12.904 },
  { name: 'Salerno', lat: 40.682, lon: 14.768 },
  { name: 'Caserta', lat: 41.072, lon: 14.331 },
  { name: 'Bari', lat: 41.117, lon: 16.872 },
  { name: 'Foggia', lat: 41.462, lon: 15.545 },
  { name: 'Taranto', lat: 40.464, lon: 17.247 },
  { name: 'Lecce', lat: 40.352, lon: 18.175 },
  { name: 'Potenza', lat: 40.639, lon: 15.805 },
  { name: 'Cosenza', lat: 39.298, lon: 16.254 },
  { name: 'Reggio Calabria', lat: 38.111, lon: 15.647 },
  { name: 'Palermo', lat: 38.116, lon: 13.361 },
  { name: 'Catania', lat: 37.508, lon: 15.083 },
  { name: 'Messina', lat: 38.194, lon: 15.554 },
  { name: 'Siracusa', lat: 37.075, lon: 15.287 },
  { name: 'Cagliari', lat: 39.224, lon: 9.122 },
  { name: 'Sassari', lat: 40.726, lon: 8.556 },
  { name: 'Olbia', lat: 40.923, lon: 9.496 },
];

/** Proiezione geografica equirettangolare calibrata sull'Italia (viewBox 540×620). */
function project(lat, lon) {
  const x = 30 + ((lon - 6.4) / 12.4) * 480;
  const y = 24 + ((47.2 - lat) / 10.7) * 572;
  return [Number(x.toFixed(1)), Number(y.toFixed(1))];
}

const toPath = (coords) =>
  coords
    .map(([lat, lon], i) => {
      const [x, y] = project(lat, lon);
      return `${i === 0 ? 'M' : 'L'} ${x} ${y}`;
    })
    .join(' ') + ' Z';

// Profili vettoriali semplificati ma fedeli (coordinate reali lat/lon) — 100% offline
const ITALY_MAINLAND = toPath([
  [43.79, 7.6],
  [44.2, 8.4],
  [44.41, 8.95],
  [44.1, 9.83],
  [43.85, 10.25],
  [43.55, 10.3],
  [42.92, 10.52],
  [42.4, 11.15],
  [42.09, 11.8],
  [41.73, 12.28],
  [41.22, 13.08],
  [41.21, 13.57],
  [40.85, 14.25],
  [40.66, 14.78],
  [40.02, 15.28],
  [39.8, 15.79],
  [38.9, 16.15],
  [38.68, 15.88],
  [38.22, 15.64],
  [37.92, 15.79],
  [38.05, 16.18],
  [38.82, 16.65],
  [39.08, 17.13],
  [39.65, 16.5],
  [40.47, 17.24],
  [40.05, 17.98],
  [39.8, 18.36],
  [40.15, 18.5],
  [40.63, 17.94],
  [41.12, 16.87],
  [41.32, 16.28],
  [41.55, 15.92],
  [41.88, 16.17],
  [41.93, 15.5],
  [42.0, 15.0],
  [42.47, 14.22],
  [43.1, 13.85],
  [43.62, 13.52],
  [44.06, 12.57],
  [44.46, 12.28],
  [44.95, 12.5],
  [45.44, 12.35],
  [45.75, 13.15],
  [45.65, 13.78],
  [46.05, 13.6],
  [46.5, 13.6],
  [46.68, 12.45],
  [47.05, 12.15],
  [46.85, 10.5],
  [46.45, 10.1],
  [46.2, 9.35],
  [45.85, 9.02],
  [46.3, 8.4],
  [45.95, 7.85],
  [45.83, 6.86],
  [45.05, 6.7],
  [44.4, 6.95],
]);

const ITALY_SICILY = toPath([
  [38.26, 15.65],
  [37.85, 15.3],
  [37.5, 15.09],
  [37.06, 15.3],
  [36.68, 15.08],
  [36.95, 14.4],
  [37.28, 13.58],
  [37.58, 12.78],
  [37.8, 12.43],
  [38.18, 12.73],
  [38.12, 13.36],
  [38.04, 14.02],
  [38.18, 14.74],
]);

const ITALY_SARDINIA = toPath([
  [41.24, 9.2],
  [40.92, 9.55],
  [40.35, 9.72],
  [39.85, 9.68],
  [39.14, 9.52],
  [39.2, 9.12],
  [38.9, 8.65],
  [39.12, 8.38],
  [39.85, 8.48],
  [40.55, 8.32],
  [40.96, 8.2],
]);

/** Risolve automaticamente le coordinate di una sede (da pin salvato, nome città o fallback elegante). */
function resolveSiteCoords(siteName, savedPins, fallbackIndex) {
  const customCity = savedPins[siteName];
  if (customCity) {
    const found = ITALY_CITIES.find((c) => c.name === customCity);
    if (found) return { lat: found.lat, lon: found.lon, matchedCity: found.name };
  }
  const lower = String(siteName || '').toLowerCase();
  const exact = ITALY_CITIES.find((c) => lower.includes(c.name.toLowerCase()));
  if (exact) return { lat: exact.lat, lon: exact.lon, matchedCity: exact.name };

  // Fallback pulito su città ben distribuite così nessuna sede si sovrappone
  const defaults = [
    { name: 'Milano', lat: 45.464, lon: 9.19 },
    { name: 'Bologna', lat: 44.495, lon: 11.343 },
    { name: 'Roma', lat: 41.902, lon: 12.496 },
    { name: 'Napoli', lat: 40.852, lon: 14.268 },
    { name: 'Torino', lat: 45.07, lon: 7.687 },
    { name: 'Bari', lat: 41.117, lon: 16.872 },
  ];
  const fb = defaults[fallbackIndex % defaults.length];
  return { lat: fb.lat, lon: fb.lon, matchedCity: '' };
}

const STATUS_STROKE = {
  ok: '#3b82f6',
  warning: '#f59e0b',
  critical: '#f25449',
  offline: '#f25449',
  pending: '#64748b',
};

/**
 * Mappa Geografica Live d'Italia (100% vettoriale SVG offline) con archi luminosi animati
 * tra ogni sede e il centro operativo ProxPulse NOC.
 *
 * @param {{ overview: any, compact?: boolean }} props
 */
export function ItalyGeoMap({ overview, compact = false }) {
  const rawUid = useId();
  const uid = useMemo(() => rawUid.replace(/[^a-zA-Z0-9_-]/g, ''), [rawUid]);
  const [savedPins, setSavedPins] = useState(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(PINS_KEY) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const [selectedSite, setSelectedSite] = useState(/** @type {string | null} */ (null));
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

  const updatePin = (siteName, cityName) => {
    const next = { ...savedPins };
    if (!cityName) delete next[siteName];
    else next[siteName] = cityName;
    setSavedPins(next);
    try {
      localStorage.setItem(PINS_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const thresholds = useMemo(() => overview?.thresholds || {}, [overview?.thresholds]);
  const sites = useMemo(() => {
    const groups = groupBySite(overview?.servers || []);
    return groups.map((g, idx) => {
      const { lat, lon, matchedCity } = resolveSiteCoords(g.name, savedPins, idx);
      const [x, y] = project(lat, lon);
      const health = computeHealthScore(g.servers, thresholds);
      const onlineCount = g.servers.filter((s) => s.reachable).length;
      const hwDrives = g.servers.flatMap((s) => (s.hwraid || []).flatMap((h) => h.drives || []));
      const totalDisks = g.servers.reduce((n, s) => n + (s.disks || []).length, 0) + hwDrives.length;
      const failedDisks =
        g.servers.reduce(
          (n, s) => n + (s.disks || []).filter((d) => diskStatus(d, thresholds) === 'critical').length,
          0,
        ) + hwDrives.filter((d) => hwDriveStatus(d, thresholds) === 'critical').length;
      const totalRaid =
        g.servers.reduce((n, s) => n + (s.pools || []).length, 0) +
        g.servers.reduce((n, s) => n + (s.hwraid || []).reduce((m, h) => m + h.arrays.length, 0), 0);
      const badRaid =
        g.servers.reduce((n, s) => n + (s.pools || []).filter((p) => poolStatus(p) !== 'ok').length, 0) +
        g.servers.reduce(
          (n, s) =>
            n + (s.hwraid || []).reduce((m, h) => m + h.arrays.filter((a) => a.health !== 'ok').length, 0),
          0,
        );
      return {
        ...g,
        x,
        y,
        matchedCity,
        health,
        onlineCount,
        totalDisks,
        failedDisks,
        totalRaid,
        badRaid,
      };
    });
  }, [overview, savedPins, thresholds]);

  // Seleziona automaticamente la prima sede con problemi (o la prima in assoluto)
  const activeSite = useMemo(() => {
    if (selectedSite) {
      const match = sites.find((s) => s.name === selectedSite);
      if (match) return match;
    }
    return sites.find((s) => s.status !== 'ok') || sites[0] || null;
  }, [selectedSite, sites]);

  const globalHealth = useMemo(
    () => computeHealthScore(overview?.servers || [], thresholds),
    [overview, thresholds],
  );

  // Hub NOC ProxPulse posizionato elegantemente nell'angolo in alto a destra sopra l'Adriatico
  const hubX = 435;
  const hubY = 92;

  return (
    <section aria-label="Mappa geografica delle sedi" className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="grid h-7 w-7 place-items-center rounded-lg border border-accent/35 bg-accent/15 text-accent-text">
            <Radio className="h-3.5 w-3.5" />
          </span>
          <div>
            <h2 className="text-sm font-semibold">Mappa Geografica Live · Sedi Italia</h2>
            <p className="text-[11px] text-muted">
              Flussi in tempo reale dalle sedi verso ProxPulse · clicca un radar per ispezionare la sede
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <StatusDot status="ok" size="h-2 w-2" pulse={false} /> Operativa
          </span>
          <span className="inline-flex items-center gap-1.5">
            <StatusDot status="warning" size="h-2 w-2" pulse={false} /> Attenzione
          </span>
          <span className="inline-flex items-center gap-1.5">
            <StatusDot status="critical" size="h-2 w-2" pulse={false} /> Critica / Offline
          </span>
        </div>
      </div>

      <div className={`grid ${compact ? 'lg:grid-cols-[1.15fr_1fr]' : 'lg:grid-cols-[1.2fr_1fr]'}`}>
        {/* Canvas geografico radar SVG */}
        <div className="topo-canvas relative flex items-center justify-center overflow-hidden p-4 sm:p-6">
          {/* Bagliore radiale d'atmosfera */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_48%,rgb(59_130_246/0.12),transparent_62%)]"
          />

          <svg
            viewBox="0 0 540 620"
            className={`relative z-10 w-full ${compact ? 'max-h-[460px]' : 'max-h-[540px]'}`}
            role="img"
            aria-label="Mappa dell'Italia con lo stato live delle sedi Proxmox"
          >
            <defs>
              <filter id={`geo-glow-${uid}`} x="-60%" y="-60%" width="220%" height="220%">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <linearGradient id={`italy-fill-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="var(--color-surface-3)" stopOpacity="0.95" />
                <stop offset="100%" stopColor="var(--color-surface-2)" stopOpacity="0.85" />
              </linearGradient>
            </defs>

            {/* Cerchi radar di sfondo centrati sull'hub */}
            <g stroke="var(--color-line-strong)" strokeOpacity="0.22" fill="none" strokeDasharray="3 6">
              <circle cx={hubX} cy={hubY} r="110" />
              <circle cx={hubX} cy={hubY} r="230" />
              <circle cx={hubX} cy={hubY} r="360" />
            </g>

            {/* Profilo vettoriale dell'Italia (Penisola, Sicilia, Sardegna) */}
            <g
              fill={`url(#italy-fill-${uid})`}
              stroke="var(--color-accent)"
              strokeOpacity="0.45"
              strokeWidth="1.6"
              strokeLinejoin="round"
            >
              <path d={ITALY_MAINLAND} />
              <path d={ITALY_SICILY} />
              <path d={ITALY_SARDINIA} />
            </g>

            {/* Archi luminosi curvi dalle sedi all'Hub ProxPulse */}
            {sites.map((site, idx) => {
              const isOff = site.status === 'offline';
              const isCrit = site.status === 'critical';
              const isWarn = site.status === 'warning';
              const isSel = activeSite?.name === site.name;
              const stroke = STATUS_STROKE[site.status] || STATUS_STROKE.ok;
              const arcId = `geo-arc-${uid}-${idx}`;

              // Punto di controllo per arco morbido convesso verso l'alto-destra
              const mx = (site.x + hubX) / 2;
              const my = (site.y + hubY) / 2;
              const lift = Math.max(32, Math.hypot(hubX - site.x, hubY - site.y) * 0.2);
              const cx = mx + lift * 0.45;
              const cy = my - lift * 0.65;
              const d = `M ${site.x} ${site.y} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${hubX} ${hubY}`;

              const dur = isCrit ? '1.8s' : isWarn ? '2.4s' : '3.0s';
              const phase = `-${((idx * 0.7) % 2.4).toFixed(2)}s`;

              return (
                <g key={`arc-${site.name}`}>
                  <path
                    id={arcId}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isSel ? 2.4 : 1.6}
                    strokeOpacity={isOff ? 0.45 : isSel ? 0.78 : 0.48}
                    strokeDasharray={isOff ? '5 5' : undefined}
                    strokeLinecap="round"
                  />
                  {!reducedMotion && !isOff && (
                    <>
                      <path
                        d={d}
                        pathLength={100}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={isSel ? 2.8 : 2}
                        strokeOpacity={0.9}
                        strokeLinecap="round"
                        className={
                          isCrit
                            ? 'topo-edge-stream-crit'
                            : isSel
                              ? 'topo-edge-stream-fast'
                              : 'topo-edge-stream'
                        }
                        style={{ animationDelay: phase }}
                      />
                      <circle
                        r={isSel ? 5.5 : 4.4}
                        fill={stroke}
                        fillOpacity="0.38"
                        filter={`url(#geo-glow-${uid})`}
                      >
                        <animateMotion dur={dur} begin={phase} repeatCount="indefinite">
                          <mpath href={`#${arcId}`} />
                        </animateMotion>
                      </circle>
                      <circle
                        r={isSel ? 2.5 : 2}
                        stroke={stroke}
                        strokeWidth="0.9"
                        className="topo-packet-core"
                      >
                        <animateMotion dur={dur} begin={phase} repeatCount="indefinite">
                          <mpath href={`#${arcId}`} />
                        </animateMotion>
                      </circle>
                    </>
                  )}
                </g>
              );
            })}

            {/* Nodo centrale Hub ProxPulse NOC */}
            <g transform={`translate(${hubX}, ${hubY})`}>
              <circle r="20" fill="#2563eb" fillOpacity="0.18" />
              <circle
                r="11"
                fill="#2563eb"
                stroke="#93c5fd"
                strokeWidth="2"
                filter={`url(#geo-glow-${uid})`}
              />
              <circle r="4" fill="#ffffff" />
              <text
                x="0"
                y="-26"
                textAnchor="middle"
                fill="var(--color-fg)"
                fontSize="11"
                fontWeight="700"
                letterSpacing="0.06em"
              >
                PROXPULSE NOC
              </text>
              <text
                x="0"
                y="-13"
                textAnchor="middle"
                fill="var(--color-accent-text)"
                fontSize="9.5"
                fontWeight="600"
              >
                Salute {globalHealth.score}/100
              </text>
            </g>

            {/* Beacon interattivi di ogni sede */}
            {sites.map((site) => {
              const stroke = STATUS_STROKE[site.status] || STATUS_STROKE.ok;
              const isSel = activeSite?.name === site.name;
              const isAlert =
                site.status === 'critical' || site.status === 'offline' || site.status === 'warning';
              const labelLeft = site.x > 330;

              return (
                <g
                  key={`pin-${site.name}`}
                  transform={`translate(${site.x}, ${site.y})`}
                  onClick={() => setSelectedSite(site.name)}
                  className="cursor-pointer"
                >
                  {/* Anello radar pulsante */}
                  {!reducedMotion && (
                    <circle r="8" fill="none" stroke={stroke} strokeWidth="1.8" strokeOpacity="0.7">
                      <animate
                        attributeName="r"
                        from="8"
                        to={isAlert ? '28' : '20'}
                        dur={isAlert ? '1.6s' : '2.8s'}
                        repeatCount="indefinite"
                      />
                      <animate
                        attributeName="stroke-opacity"
                        from="0.75"
                        to="0"
                        dur={isAlert ? '1.6s' : '2.8s'}
                        repeatCount="indefinite"
                      />
                    </circle>
                  )}

                  {isSel && (
                    <circle r="15" fill={stroke} fillOpacity="0.22" stroke={stroke} strokeWidth="1.5" />
                  )}

                  <circle
                    r={isSel ? 8.5 : 7}
                    fill={stroke}
                    stroke="#ffffff"
                    strokeWidth="2"
                    filter={`url(#geo-glow-${uid})`}
                  />

                  {/* Etichetta leggibile della sede */}
                  <g transform={`translate(${labelLeft ? -14 : 14}, -11)`}>
                    <rect
                      x={labelLeft ? -124 : 0}
                      y="0"
                      width="124"
                      height="30"
                      rx="9"
                      fill="var(--color-surface)"
                      fillOpacity="0.92"
                      stroke={isSel ? stroke : 'var(--color-line-strong)'}
                      strokeWidth={isSel ? '1.5' : '1'}
                    />
                    <text
                      x={labelLeft ? -115 : 9}
                      y="13"
                      fill="var(--color-fg)"
                      fontSize="10.5"
                      fontWeight="700"
                    >
                      {site.name.slice(0, 15)}
                    </text>
                    <text x={labelLeft ? -115 : 9} y="24" fill="var(--color-muted)" fontSize="9">
                      {site.onlineCount}/{site.servers.length} online · {site.health.score}/100
                    </text>
                  </g>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Pannello laterale interattivo della sede selezionata + elenco rapido */}
        <div className="flex flex-col border-t border-line bg-surface p-5 lg:border-l lg:border-t-0">
          {activeSite ? (
            <div className="flex flex-1 flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <MapPin className="h-4 w-4 shrink-0 text-accent-text" />
                    <h3 className="truncate text-base font-bold">{activeSite.name}</h3>
                    <StatusBadge status={activeSite.status} />
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {activeSite.onlineCount}/{activeSite.servers.length} server online ·{' '}
                    {activeSite.totalDisks} dischi · {activeSite.totalRaid} array RAID
                  </p>
                </div>
                <div className="flex flex-col items-center">
                  <RingGauge
                    value={activeSite.health.score}
                    size={54}
                    stroke={4.5}
                    invert
                    warn={88}
                    crit={60}
                  />
                  <span className="mt-0.5 text-[10px] font-semibold text-muted">Salute</span>
                </div>
              </div>

              {/* Indicatori sintetici della sede */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-line bg-surface-2/60 p-3">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-faint">
                    <Server className="h-3 w-3" /> Server
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold">
                    {activeSite.onlineCount}/{activeSite.servers.length}
                  </div>
                </div>
                <div className="rounded-xl border border-line bg-surface-2/60 p-3">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-faint">
                    <HardDrive className="h-3 w-3" /> Dischi
                  </div>
                  <div
                    className={`mt-1 font-mono text-sm font-bold ${activeSite.failedDisks ? 'text-crit' : 'text-ok'}`}
                  >
                    {activeSite.failedDisks
                      ? `${activeSite.failedDisks} guasti`
                      : `${activeSite.totalDisks} OK`}
                  </div>
                </div>
                <div className="rounded-xl border border-line bg-surface-2/60 p-3">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-faint">
                    <Database className="h-3 w-3" /> RAID
                  </div>
                  <div
                    className={`mt-1 font-mono text-sm font-bold ${activeSite.badRaid ? 'text-crit' : 'text-ok'}`}
                  >
                    {activeSite.badRaid ? `${activeSite.badRaid} degr.` : `${activeSite.totalRaid} OK`}
                  </div>
                </div>
              </div>

              {/* Lista server della sede */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                  Server nella sede
                </div>
                {activeSite.servers.map((s) => (
                  <Link
                    key={s.id}
                    to={`/servers/${s.id}`}
                    className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/40 px-3 py-2 text-xs transition hover:border-accent/45 hover:bg-surface-2"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <StatusDot status={s.status} size="h-2 w-2" pulse={s.status === 'critical'} />
                      <span className="truncate font-semibold text-fg">{s.name}</span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 text-muted">
                      <span className="font-mono uppercase">{s.type}</span>
                      <ArrowUpRight className="h-3 w-3" />
                    </span>
                  </Link>
                ))}
              </div>

              {/* Scelta rapida della città sulla mappa per sedi con nomi personalizzati */}
              {!compact && (
                <div className="rounded-xl border border-line bg-surface-2/40 p-3">
                  <label htmlFor={`pin-city-${uid}`} className="block text-[11px] font-medium text-muted">
                    Posizione sulla mappa per “{activeSite.name}”
                  </label>
                  <select
                    id={`pin-city-${uid}`}
                    value={savedPins[activeSite.name] || activeSite.matchedCity || ''}
                    onChange={(e) => updatePin(activeSite.name, e.target.value)}
                    className="input mt-1.5 py-1.5 text-xs"
                  >
                    <option value="">Automatica (dal nome sede)</option>
                    {ITALY_CITIES.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Pulsanti rapidi per cambiare sede + Apri sede */}
              <div className="mt-auto space-y-3 border-t border-line pt-3">
                <div className="flex flex-wrap gap-1.5">
                  {sites.map((s) => (
                    <button
                      key={s.name}
                      type="button"
                      onClick={() => setSelectedSite(s.name)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                        activeSite.name === s.name
                          ? 'border-[#2563eb] bg-[#2563eb] text-white'
                          : 'border-line bg-surface-2 text-muted hover:text-fg'
                      }`}
                    >
                      <StatusDot status={s.status} size="h-1.5 w-1.5" pulse={false} />
                      <span>{s.name}</span>
                    </button>
                  ))}
                </div>
                <Link
                  to={`/sites/${encodeURIComponent(activeSite.name)}`}
                  className="btn-primary w-full justify-center py-2 text-xs"
                >
                  <Activity className="h-3.5 w-3.5" />
                  Apri cockpit sede {activeSite.name} →
                </Link>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted">Collega la prima sede per visualizzarla sulla mappa.</p>
          )}
        </div>
      </div>
    </section>
  );
}
