import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Database,
  HardDrive,
  MapPin,
  Maximize2,
  Minimize2,
  Radio,
  Server,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import Logo from '../components/Logo.jsx';
import { RingGauge, StatusBadge, StatusDot, TypeBadge, useTitle } from '../components/ui.jsx';
import { useData } from '../data.jsx';
import { Loading } from '../useApi.jsx';
import { groupBySite } from '../sites.js';
import { diskStatus, hwDriveStatus, poolStatus } from '../../../shared/health.js';

const RANK = { offline: 0, critical: 1, warning: 2, pending: 3, ok: 4 };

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
 * Modalità Wallboard TV / NOC (/wallboard): vista a schermo intero ad alto contrasto pensata
 * per monitor da ufficio o sala controllo, leggibile a colpo d'occhio da distanza.
 */
export default function Wallboard() {
  useTitle('Modalità TV');
  const navigate = useNavigate();
  const { overview, error, live } = useData();
  const [now, setNow] = useState(() => new Date());
  const [sound, setSound] = useState(false);
  const [isFs, setIsFs] = useState(false);
  const prevCritCount = useRef(/** @type {number | null} */ (null));

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    const onFs = () => setIsFs(Boolean(document.fullscreenElement));
    const onKey = (e) => {
      if (e.key === 'Escape' && !document.fullscreenElement) navigate('/');
    };
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('keydown', onKey);
    return () => {
      clearInterval(t);
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('keydown', onKey);
    };
  }, [navigate]);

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
    const activeProblems = (overview.issues || []).length;
    const criticalProblems = (overview.issues || []).filter(
      (i) => i.severity === 'critical' || i.severity === 'offline',
    ).length;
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
    };
  }, [overview, sites]);

  useEffect(() => {
    if (!stats) return;
    if (prevCritCount.current !== null && stats.criticalProblems > prevCritCount.current && sound) {
      playAlertTone();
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

  return (
    <div className="flex min-h-full flex-col bg-bg text-fg">
      {/* Barra superiore ad alto contrasto per monitor TV / NOC */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface/90 px-4 py-3 backdrop-blur sm:px-6">
        <div className="flex items-center gap-3">
          <Logo className="h-9 w-9 shrink-0" />
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-base font-semibold tracking-tight sm:text-lg">ProxPulse · Modalità TV</h1>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                  live ? 'border-ok/40 bg-ok/15 text-ok' : 'border-line bg-surface-2 text-muted'
                }`}
              >
                <Radio className={`h-3 w-3 ${live ? 'animate-pulse' : ''}`} />
                {live ? 'Live' : 'Auto'}
              </span>
            </div>
            <p className="text-xs text-muted">Monitoraggio continuo sedi, server Proxmox, RAID e dischi</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
          <Link to="/" className="btn-primary py-1.5 text-xs">
            <ArrowLeft className="h-3.5 w-3.5" /> Esci
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1680px] flex-1 space-y-6 p-4 sm:p-6">
        {/* Semaforo gigante leggibile a distanza */}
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

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              {
                icon: MapPin,
                label: 'Sedi OK',
                val: `${stats.sitesOk}/${stats.totalSites}`,
                pct: stats.totalSites ? Math.round((stats.sitesOk / stats.totalSites) * 100) : 100,
              },
              {
                icon: Server,
                label: 'Server online',
                val: `${stats.onlineServers}/${stats.totalServers}`,
                pct: stats.totalServers ? Math.round((stats.onlineServers / stats.totalServers) * 100) : 100,
              },
              {
                icon: HardDrive,
                label: 'Dischi sani',
                val: `${stats.totalDisks - stats.badDisks}/${stats.totalDisks}`,
                pct: stats.totalDisks
                  ? Math.round(((stats.totalDisks - stats.badDisks) / stats.totalDisks) * 100)
                  : 100,
              },
              {
                icon: Database,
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
                <RingGauge value={m.pct} size={42} stroke={3.5} invert warn={99} crit={80} />
                <div>
                  <div className="text-[11px] font-medium text-muted">{m.label}</div>
                  <div className="font-mono text-base font-bold tabular-nums">{m.val}</div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Griglia visiva delle sedi: le sedi con problemi compaiono sempre in alto */}
        <section aria-label="Stato delle sedi" className="grid gap-5 lg:grid-cols-2 2xl:grid-cols-3">
          {sites.map((g) => {
            const hasCrit = g.status === 'critical' || g.status === 'offline';
            const hasWarn = g.status === 'warning';
            const maint = g.servers.some((s) => Boolean(s.maintenanceUntil));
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
                            <StatusDot status={s.status} size="h-2.5 w-2.5" pulse={s.status === 'offline'} />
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
      </main>
    </div>
  );
}
