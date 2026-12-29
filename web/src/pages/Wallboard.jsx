import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Database,
  FileKey2,
  Globe,
  HardDrive,
  HeartPulse,
  LayoutGrid,
  MapPin,
  Maximize2,
  Minimize2,
  Network,
  Pause,
  Play,
  Radio,
  Server,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import Logo from '../components/Logo.jsx';
import { RingGauge, StatusBadge, StatusDot, TypeBadge, useTitle } from '../components/ui.jsx';
import { ItalyGeoMap } from '../components/ItalyGeoMap.jsx';
import { InfraTopology } from '../components/InfraTopology.jsx';
import { DriveBayView } from '../components/DriveBayView.jsx';
import { PulseEcgBoard } from '../components/PulseEcg.jsx';
import { useData } from '../data.jsx';
import { Loading } from '../useApi.jsx';
import { groupBySite } from '../sites.js';
import {
  certDaysLeft,
  certStatus,
  computeHealthScore,
  diskStatus,
  hwDriveStatus,
  poolStatus,
} from '../../../shared/health.js';

const RANK = { offline: 0, critical: 1, warning: 2, pending: 3, ok: 4 };
const TOUR_SECONDS = 20;

const SCENES = [
  { id: 'sites', label: 'Stato Sedi', icon: LayoutGrid },
  { id: 'geo', label: 'Mappa Italia', icon: Globe },
  { id: 'topology', label: 'Topologia Live', icon: Network },
  { id: 'ecg', label: 'ECG Live', icon: HeartPulse },
  { id: 'disks', label: 'Dischi & TLS', icon: HardDrive },
];

/** Breve segnale acustico discreto (solo se l'utente attiva esplicitamente l'audio). */
function playAlertTone() {
  try {
    const AudioCtx = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    /* audio non disponibile */
  }
}

/** Raccoglie i LED dei dischi fisici di un server per la striscia visiva TV. */
function diskLedsOf(s, thresholds) {
  const hwDrives = (s.hwraid || []).flatMap((h) => h.drives || []);
  const hwSerials = new Set(hwDrives.map((d) => d.serial).filter(Boolean));
  const leds = [];
  for (const d of hwDrives) {
    leds.push({
      id: `hw:${d.controller}:${d.slot}`,
      status: hwDriveStatus(d, thresholds),
      label: `${d.slot} (${d.state || 'OK'})`,
    });
  }
  for (const d of s.disks || []) {
    if (d.serial && hwSerials.has(d.serial)) continue;
    leds.push({
      id: `pve:${d.node}:${d.devpath}`,
      status: diskStatus(d, thresholds),
      label: `${d.devpath.replace(/^\/dev\//, '')} (${d.health || 'OK'})`,
    });
  }
  return leds;
}

/**
 * Modalità Wallboard TV / NOC (/wallboard):
 * vista a schermo intero con Regia Automatica (Auto-Tour) tra Stato Sedi, Mappa Italia Live,
 * Topologia con flussi animati e Dischi/Certificati TLS.
 */
export default function Wallboard({
  kiosk = false,
  kioskLabel = /** @type {string | null} */ (null),
  onLogout = /** @type {(() => void) | null} */ (null),
}) {
  useTitle('Modalità TV');
  const navigate = useNavigate();
  const { overview, error, live } = useData();
  const [now, setNow] = useState(() => new Date());
  const [scene, setScene] = useState('sites');
  const [autoTour, setAutoTour] = useState(true);
  const [countdown, setCountdown] = useState(TOUR_SECONDS);
  const [sound, setSound] = useState(false);
  const [isFs, setIsFs] = useState(false);
  const prevCritCount = useRef(/** @type {number | null} */ (null));

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    const onFs = () => setIsFs(Boolean(document.fullscreenElement));
    const onKey = (e) => {
      if (e.key === 'Escape' && !document.fullscreenElement && !kiosk) navigate('/');
      if (e.key === '1') {
        setScene('sites');
        setCountdown(TOUR_SECONDS);
      }
      if (e.key === '2') {
        setScene('geo');
        setCountdown(TOUR_SECONDS);
      }
      if (e.key === '3') {
        setScene('topology');
        setCountdown(TOUR_SECONDS);
      }
      if (e.key === '4') {
        setScene('ecg');
        setCountdown(TOUR_SECONDS);
      }
      if (e.key === '5') {
        setScene('disks');
        setCountdown(TOUR_SECONDS);
      }
    };
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('keydown', onKey);
    return () => {
      clearInterval(t);
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('keydown', onKey);
    };
  }, [navigate, kiosk]);

  // Timer Regia Automatica (ruota tra le 4 scene ogni 20 secondi)
  useEffect(() => {
    if (!autoTour) return undefined;
    const id = setInterval(() => {
      setCountdown((c) => {
        if (c <= 1) {
          setScene((cur) => {
            const idx = SCENES.findIndex((x) => x.id === cur);
            return SCENES[(idx + 1) % SCENES.length].id;
          });
          return TOUR_SECONDS;
        }
        return c - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [autoTour]);

  const sites = useMemo(() => {
    if (!overview) return [];
    return [...groupBySite(overview.servers)].sort(
      (a, b) => (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9) || a.name.localeCompare(b.name, 'it'),
    );
  }, [overview]);

  const stats = useMemo(() => {
    if (!overview) return null;
    const servers = overview.servers || [];
    const thresholds = overview.thresholds;
    const onlineServers = servers.filter((s) => s.reachable).length;
    const sitesOk = sites.filter((g) => g.status === 'ok').length;
    const allDiskLeds = servers.flatMap((s) => diskLedsOf(s, thresholds));
    const badDisks = allDiskLeds.filter((d) => d.status === 'critical').length;
    const pools = servers.flatMap((s) => s.pools || []);
    const hwArrays = servers.flatMap((s) => (s.hwraid || []).flatMap((h) => h.arrays || []));
    const totalRaid = pools.length + hwArrays.length;
    const badRaid =
      pools.filter((p) => poolStatus(p) !== 'ok').length + hwArrays.filter((a) => a.health !== 'ok').length;
    const activeProblems = (overview.issues || []).filter((i) => i.severity !== 'info').length;
    const criticalProblems = (overview.issues || []).filter(
      (i) => i.severity === 'critical' || i.severity === 'offline',
    ).length;
    const health = computeHealthScore(servers, thresholds);
    const expiringCerts = servers
      .flatMap((s) =>
        (s.certs || [])
          .map((c) => ({
            key: `${s.id}|${c.node}`,
            server: s.name,
            site: s.site,
            node: c.node,
            status: certStatus(c, thresholds),
            days: certDaysLeft(c) ?? 0,
          }))
          .filter((x) => x.status === 'warning' || x.status === 'critical'),
      )
      .sort((a, b) => a.days - b.days);

    return {
      totalServers: servers.length,
      onlineServers,
      totalSites: sites.length,
      sitesOk,
      totalDisks: allDiskLeds.length,
      badDisks,
      totalRaid,
      badRaid,
      activeProblems,
      criticalProblems,
      health,
      expiringCerts,
    };
  }, [overview, sites]);

  // Su nuovo allarme critico: suona (se abilitato) e porta subito in primo piano Stato Sedi
  useEffect(() => {
    if (!stats) return;
    if (prevCritCount.current !== null && stats.criticalProblems > prevCritCount.current) {
      if (sound) playAlertTone();
      setScene('sites');
      setCountdown(TOUR_SECONDS);
    }
    prevCritCount.current = stats.criticalProblems;
  }, [stats, sound]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      /* browser rifiuta fullscreen */
    }
  };

  if (!overview || !stats) return <Loading error={error} />;

  const allGood = stats.activeProblems === 0 && stats.onlineServers === stats.totalServers;
  const clock = now.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const tourPct = autoTour ? Math.round(((TOUR_SECONDS - countdown) / TOUR_SECONDS) * 100) : 0;
  const liveIssues = (overview.issues || []).filter((i) => i.severity !== 'info').slice(0, 6);

  return (
    <div className="flex min-h-full flex-col bg-bg text-fg">
      {/* Barra superiore ad alto contrasto con controlli Regia TV */}
      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Logo className="h-9 w-9 shrink-0" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight sm:text-lg">ProxPulse · Modalità TV</h1>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                    live ? 'border-ok/40 bg-ok/15 text-ok' : 'border-line bg-surface-2 text-muted'
                  }`}
                >
                  <Radio className={`h-3 w-3 ${live ? 'animate-pulse' : ''}`} />
                  {live ? 'Live' : 'Auto'}
                </span>
                <span
                  className={`hidden rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold sm:inline-flex ${
                    stats.health.status === 'critical'
                      ? 'border-crit/40 bg-crit/10 text-crit'
                      : stats.health.status === 'warning'
                        ? 'border-warn/40 bg-warn/10 text-warn'
                        : 'border-ok/35 bg-ok/10 text-ok'
                  }`}
                >
                  Salute {stats.health.score}/100
                </span>
              </div>
              <p className="hidden text-xs text-muted sm:block">
                Centro operativo NOC · usa i tasti 1-5 o lascia attiva la Regia automatica
              </p>
            </div>
          </div>

          {/* Selettore delle 4 scene TV */}
          <nav aria-label="Scene Modalità TV" className="flex flex-wrap items-center gap-1.5">
            {SCENES.map((sc, idx) => {
              const Icon = sc.icon;
              const active = scene === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => {
                    setScene(sc.id);
                    setCountdown(TOUR_SECONDS);
                  }}
                  aria-pressed={active}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'border-[#2563eb] bg-[#2563eb] text-white shadow-[0_6px_16px_-6px_rgb(37_99_235/0.75)]'
                      : 'border-line bg-surface-2 text-muted hover:text-fg'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">{sc.label}</span>
                  <span className="font-mono text-[10px] opacity-75 md:hidden">{idx + 1}</span>
                </button>
              );
            })}
          </nav>

          {/* Controlli Regia, Orologio, Audio, Schermo intero, Esci */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setAutoTour((v) => !v);
                setCountdown(TOUR_SECONDS);
              }}
              aria-pressed={autoTour}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                autoTour
                  ? 'border-accent/45 bg-accent/15 text-accent-text'
                  : 'border-line bg-surface-2 text-muted hover:text-fg'
              }`}
              title={autoTour ? 'Metti in pausa la rotazione automatica' : 'Avvia la rotazione automatica'}
            >
              {autoTour ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{autoTour ? `Regia ${countdown}s` : 'Regia in pausa'}</span>
            </button>
            <span className="rounded-xl border border-line bg-surface-2 px-3 py-1.5 font-mono text-sm font-semibold tabular-nums">
              {clock}
            </span>
            <button
              type="button"
              className="btn-ghost px-2.5 py-1.5 text-xs"
              onClick={() => setSound((s) => !s)}
              aria-pressed={sound}
              aria-label={sound ? 'Disattiva avviso sonoro' : 'Attiva avviso sonoro'}
              title={sound ? 'Audio allarmi attivo' : 'Audio allarmi spento'}
            >
              {sound ? <Volume2 className="h-4 w-4 text-accent-text" /> : <VolumeX className="h-4 w-4" />}
            </button>
            <button
              type="button"
              className="btn-ghost px-2.5 py-1.5 text-xs"
              onClick={toggleFullscreen}
              aria-label={isFs ? 'Esci da schermo intero' : 'Schermo intero'}
              title={isFs ? 'Esci da schermo intero' : 'Schermo intero'}
            >
              {isFs ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
            {kiosk ? (
              onLogout ? (
                <button
                  type="button"
                  onClick={onLogout}
                  className="btn-ghost py-1.5 text-xs"
                  title={kioskLabel ? `Modalità TV Kiosk (${kioskLabel})` : 'Chiudi sessione TV Kiosk'}
                >
                  TV Kiosk
                </button>
              ) : null
            ) : (
              <Link to="/" className="btn-primary py-1.5 text-xs">
                <ArrowLeft className="h-3.5 w-3.5" /> Esci
              </Link>
            )}
          </div>
        </div>
        {/* Barra avanzamento Regia automatica */}
        <div className="h-0.5 w-full bg-surface-2" aria-hidden="true">
          <div
            className="h-full bg-gradient-to-r from-[#2563eb] to-[#38bdf8] transition-all duration-1000 ease-linear"
            style={{ width: `${tourPct}%` }}
          />
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1680px] flex-1 space-y-6 p-4 sm:p-6">
        {/* Semaforo gigante leggibile a distanza (sempre visibile in testa) */}
        <section
          aria-label="Stato globale"
          className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5 sm:p-6 ${
            allGood
              ? 'border-ok/40 bg-gradient-to-r from-ok/15 via-surface to-surface'
              : stats.criticalProblems > 0
                ? 'border-crit/50 bg-gradient-to-r from-crit/15 via-surface to-surface'
                : 'border-warn/50 bg-gradient-to-r from-warn/15 via-surface to-surface'
          }`}
        >
          <div className="flex items-center gap-4">
            <span
              className={`grid h-14 w-14 shrink-0 place-items-center rounded-2xl ${
                allGood
                  ? 'bg-ok/20 text-ok'
                  : stats.criticalProblems > 0
                    ? 'bg-crit/20 text-crit'
                    : 'bg-warn/20 text-warn'
              }`}
              aria-hidden="true"
            >
              {allGood ? <CheckCircle2 className="h-8 w-8" /> : <AlertTriangle className="h-8 w-8" />}
            </span>
            <div>
              <h2 className="text-xl font-bold tracking-tight sm:text-2xl">
                {allGood
                  ? 'Tutte le sedi funzionano regolarmente'
                  : `${stats.activeProblems} ${stats.activeProblems === 1 ? 'problema attivo richiede' : 'problemi attivi richiedono'} attenzione`}
              </h2>
              <p className="mt-0.5 text-sm text-muted">
                {stats.onlineServers} su {stats.totalServers} server online ·{' '}
                {stats.totalDisks - stats.badDisks} su {stats.totalDisks} dischi sani ·{' '}
                {stats.totalRaid - stats.badRaid} su {stats.totalRaid} RAID integri
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              {
                label: 'Salute',
                val: `${stats.health.score}/100`,
                pct: stats.health.score,
              },
              {
                label: 'Sedi OK',
                val: `${stats.sitesOk}/${stats.totalSites}`,
                pct: stats.totalSites ? Math.round((stats.sitesOk / stats.totalSites) * 100) : 100,
              },
              {
                label: 'Server online',
                val: `${stats.onlineServers}/${stats.totalServers}`,
                pct: stats.totalServers ? Math.round((stats.onlineServers / stats.totalServers) * 100) : 100,
              },
              {
                label: 'Dischi sani',
                val: `${stats.totalDisks - stats.badDisks}/${stats.totalDisks}`,
                pct: stats.totalDisks
                  ? Math.round(((stats.totalDisks - stats.badDisks) / stats.totalDisks) * 100)
                  : 100,
              },
              {
                label: 'RAID integri',
                val: stats.totalRaid ? `${stats.totalRaid - stats.badRaid}/${stats.totalRaid}` : '—',
                pct: stats.totalRaid
                  ? Math.round(((stats.totalRaid - stats.badRaid) / stats.totalRaid) * 100)
                  : 100,
              },
            ].map((m) => (
              <div
                key={m.label}
                className="flex items-center gap-3 rounded-xl border border-line bg-surface/90 px-3.5 py-2.5"
              >
                <RingGauge value={m.pct} size={42} stroke={3.5} invert warn={95} crit={75} />
                <div>
                  <div className="text-[11px] font-medium text-muted">{m.label}</div>
                  <div className="font-mono text-base font-bold tabular-nums">{m.val}</div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* SCENA ATTIVA DELLA REGIA NOC */}
        {scene === 'geo' ? (
          <ItalyGeoMap overview={overview} compact />
        ) : scene === 'topology' ? (
          <InfraTopology overview={overview} />
        ) : scene === 'ecg' ? (
          <PulseEcgBoard overview={overview} />
        ) : scene === 'disks' ? (
          <div className="space-y-6">
            {stats.expiringCerts.length > 0 && (
              <section
                aria-label="Certificati TLS in scadenza"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warn/45 bg-warn/[0.06] px-5 py-4"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <FileKey2 className="h-5 w-5 text-warn" />
                  <span className="text-sm font-bold text-fg">
                    Certificati TLS da rinnovare ({stats.expiringCerts.length}):
                  </span>
                  {stats.expiringCerts.map((c) => (
                    <span
                      key={c.key}
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                        c.status === 'critical'
                          ? 'border-crit/45 bg-crit/15 text-crit'
                          : 'border-warn/45 bg-warn/15 text-warn'
                      }`}
                    >
                      {c.node} ({c.site || c.server}) · {c.days < 0 ? 'SCADUTO' : `${c.days}g`}
                    </span>
                  ))}
                </div>
                <Link to="/certs" className="btn-primary py-1.5 text-xs">
                  Apri Certificati →
                </Link>
              </section>
            )}
            <DriveBayView servers={overview.servers} thresholds={overview.thresholds} />
          </div>
        ) : (
          /* SCENA 1: Griglia visiva delle sedi (peggiori in alto) */
          <section aria-label="Stato delle sedi" className="grid gap-5 lg:grid-cols-2 2xl:grid-cols-3">
            {sites.map((g) => {
              const hasCrit = g.status === 'critical' || g.status === 'offline';
              const hasWarn = g.status === 'warning';
              const maint = g.servers.some((s) => Boolean(s.maintenanceUntil));
              const siteHealth = computeHealthScore(g.servers, overview.thresholds);
              return (
                <div
                  key={g.name}
                  className={`flex flex-col overflow-hidden rounded-2xl border bg-surface transition ${
                    hasCrit
                      ? 'border-crit/55 shadow-[0_0_28px_-10px_rgb(242_84_73/0.45)]'
                      : hasWarn
                        ? 'border-warn/50'
                        : 'border-line'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 border-b border-line bg-surface-2/60 px-5 py-3.5">
                    <Link
                      to={`/sites/${encodeURIComponent(g.name)}`}
                      className="flex min-w-0 items-center gap-2.5 hover:text-accent-text"
                    >
                      <StatusDot status={g.status} size="h-3 w-3" pulse={hasCrit} />
                      <h2 className="truncate text-lg font-bold tracking-tight">{g.name}</h2>
                    </Link>
                    <div className="flex items-center gap-2">
                      {maint && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-info/35 bg-info/15 px-2.5 py-0.5 text-[11px] font-medium text-info">
                          <Wrench className="h-3 w-3" /> Manutenzione
                        </span>
                      )}
                      <span className="font-mono text-xs font-semibold text-muted">
                        {siteHealth.score}/100
                      </span>
                      <StatusBadge status={g.status} />
                    </div>
                  </div>

                  <div className="flex-1 divide-y divide-line/70">
                    {g.servers.map((s) => {
                      const leds = diskLedsOf(s, overview.thresholds);
                      const topIssues = (s.issues || []).filter((i) => i.severity !== 'info').slice(0, 2);
                      return (
                        <Link
                          key={s.id}
                          to={`/servers/${s.id}`}
                          className="block px-5 py-3.5 transition hover:bg-surface-2/50"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <StatusDot
                                status={s.status}
                                size="h-2.5 w-2.5"
                                pulse={s.status === 'offline'}
                              />
                              <h3 className="truncate text-sm font-semibold text-fg">{s.name}</h3>
                              <TypeBadge type={s.type} />
                            </div>
                            <span className="font-mono text-xs text-muted">
                              {s.reachable
                                ? `${(s.nodes || []).filter((n) => n.online).length}/${(s.nodes || []).length} nodi`
                                : 'Offline'}
                            </span>
                          </div>

                          {leds.length > 0 && (
                            <div
                              className="mt-2.5 flex flex-wrap items-center gap-1.5"
                              aria-label="Stato dischi"
                            >
                              {leds.map((led) => (
                                <span
                                  key={led.id}
                                  title={led.label}
                                  className={`h-2.5 w-5 rounded-sm ${
                                    led.status === 'critical'
                                      ? 'bg-crit shadow-[0_0_8px_rgb(242_84_73/0.8)]'
                                      : led.status === 'warning'
                                        ? 'bg-warn'
                                        : led.status === 'ok'
                                          ? 'bg-ok/85'
                                          : 'bg-surface-3'
                                  }`}
                                />
                              ))}
                              <span className="ml-1 font-mono text-[11px] text-faint">
                                {leds.length} {leds.length === 1 ? 'disco' : 'dischi'}
                              </span>
                            </div>
                          )}

                          {topIssues.length > 0 && (
                            <ul className="mt-2 space-y-1">
                              {topIssues.map((iss, idx) => (
                                <li
                                  key={idx}
                                  className={`truncate text-xs font-medium ${
                                    iss.severity === 'critical' || iss.severity === 'offline'
                                      ? 'text-crit'
                                      : 'text-warn'
                                  }`}
                                >
                                  • {iss.message}
                                </li>
                              ))}
                            </ul>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </main>

      {/* Ticker NOC inferiore con gli avvisi live */}
      <footer className="border-t border-line bg-surface/95 px-4 py-2.5 sm:px-6">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-semibold text-accent-text">
              <MapPin className="h-3.5 w-3.5" />
              NOC Live
            </span>
            {liveIssues.length ? (
              liveIssues.slice(0, 3).map((i, idx) => (
                <span
                  key={idx}
                  className={`truncate ${
                    i.severity === 'critical' || i.severity === 'offline' ? 'text-crit' : 'text-warn'
                  }`}
                >
                  <strong>{i.server}:</strong> {i.message}
                </span>
              ))
            ) : (
              <span className="text-ok">Nessun avviso attivo su nessuna sede.</span>
            )}
          </div>
          <span className="hidden items-center gap-2 font-mono text-[11px] text-faint lg:inline-flex">
            <Server className="h-3 w-3" /> {stats.onlineServers}/{stats.totalServers} server ·
            <Database className="h-3 w-3" /> {stats.totalRaid} RAID
          </span>
        </div>
      </footer>
    </div>
  );
}
