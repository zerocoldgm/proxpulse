import { fullName } from '../../shared/servers.js';
import { effectiveThresholds } from './servers.js';
import { evaluate } from './health.js';
import { collectPve } from '../collectors/pve.js';
import { collectPbs } from '../collectors/pbs.js';
import { createClient } from '../collectors/api-client.js';
import { createReportApi } from '../agent/transport.js';
import { isOutdated } from '../agent/report.js';
import { detectSiteOutages } from './site-outage.js';
import { readVpsHealth } from './vps-health.js';
import { formatLocalDateTime } from '../lib/time.js';
import { log } from '../lib/log.js';

const COLLECTORS = { pve: collectPve, pbs: collectPbs };

function emptySnapshot(server) {
  return {
    id: server.id,
    name: server.name,
    site: server.site || '',
    type: server.type,
    mode: server.mode,
    profile: server.profile || 'full',
    host: server.host || null,
    port: server.port || null,
    guiUrl: server.guiUrl || '',
    bmcUrl: server.bmcUrl || '',
    notes: server.notes || '',
    tags: Array.isArray(server.tags) ? server.tags : [],
    thresholdOverrides: server.thresholdOverrides || null,
    enabled: server.enabled !== false,
    reachable: false,
    awaitingAgent: false,
    error: null,
    lastCheck: null,
    lastReportAt: null,
    latencyMs: null,
    version: null,
    eol: null,
    cluster: null,
    nodes: [],
    certs: [],
    aptUpdates: [],
    nodeSystems: [],
    passports: [],
    network: [],
    ntp: [],
    lvmThin: [],
    services: [],
    oomEvents: [],
    agentPerf: [],
    ups: [],
    pbsHealth: null,
    disks: [],
    pools: [],
    storages: [],
    guests: null,
    guestList: [],
    backups: null,
    failedTasks: [],
    ceph: null,
    warnings: [],
    hwraid: [],
    agentNodes: [],
    outdatedAgents: [],
  };
}

const fmtTime = (iso) => formatLocalDateTime(iso);

/** Ricava il dispositivo fisico di base da una partizione mdadm (es. sda1 → /dev/sda, nvme0n1p2 → /dev/nvme0n1). */
function baseBlockDev(slot) {
  const s = String(slot || '').replace(/^\/dev\//, '');
  const nvme = s.match(/^(nvme\d+n\d+)(?:p\d+)?$/);
  if (nvme) return `/dev/${nvme[1]}`;
  const sd = s.match(/^([shv]d[a-z]+)\d*$/);
  if (sd) return `/dev/${sd[1]}`;
  return null;
}

function fmtSizeBytes(bytes) {
  if (!bytes || bytes <= 0) return '';
  if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(2)} TB`;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

/** Arricchisce i dischi fisici con temperatura e contatori SMART inviati dall'agent. */
function attachDiskSmart(disks, nodeReports) {
  const byNode = new Map();
  for (const r of nodeReports) {
    if (r.smart && Object.keys(r.smart).length) byNode.set(r.node, r.smart);
  }
  if (!byNode.size) return;
  for (const d of disks) {
    const s = byNode.get(d.node)?.[d.devpath];
    if (!s) continue;
    if (s.temp !== undefined) d.temp = s.temp;
    if (s.reallocated !== undefined) d.reallocated = s.reallocated;
    if (s.pending !== undefined) d.pending = s.pending;
    if (s.uncorrectable !== undefined) d.uncorrectable = s.uncorrectable;
    if (s.mediaErrors !== undefined) d.mediaErrors = s.mediaErrors;
  }
}

/**
 * Arricchisce i dischi di RAID software `mdadm` con modello, seriale, capacità, temperatura e
 * usura del disco fisico visto da Proxmox sullo stesso nodo. Non modifica i report salvati.
 */
function enrichMdadm(hwraid, disks) {
  if (!hwraid.length || !disks.length) return hwraid;
  const diskByKey = new Map(disks.map((d) => [`${d.node}|${d.devpath}`, d]));
  return hwraid.map((h) => {
    if (!h.drives.some((d) => d.controller === 'md')) return h;
    return {
      ...h,
      drives: h.drives.map((d) => {
        if (d.controller !== 'md') return d;
        const dev = baseBlockDev(d.slot);
        const phys = dev && diskByKey.get(`${h.node}|${dev}`);
        if (!phys) return d;
        const model = d.model || [phys.vendor, phys.model].filter(Boolean).join(' ');
        const tempC = d.tempC ?? (typeof phys.temp === 'number' ? phys.temp : null);
        return {
          ...d,
          model,
          serial: d.serial || phys.serial || '',
          size: d.size || fmtSizeBytes(phys.size),
          type: d.type || (phys.type && phys.type !== 'unknown' ? phys.type.toUpperCase() : ''),
          tempC,
          temperature: d.temperature || (tempC !== null ? `${tempC}°C` : ''),
          wearout: d.wearout ?? (typeof phys.wearout === 'number' ? phys.wearout : null),
          smartAlert: d.smartAlert || phys.health === 'FAILED',
        };
      }),
    };
  });
}

/**
 * Problemi che non si possono verificare con questo controllo: tutti se il server non risponde,
 * altrimenti quelli dei nodi spenti o che non inviano dati.
 */
function unseenCheck(snap) {
  if (!snap.reachable) return (entry) => entry.id !== 'offline';
  const blind = new Set([
    ...(snap.nodes || []).filter((n) => !n.online).map((n) => n.name),
    ...(snap.agentNodes || []).filter((a) => a.stale).map((a) => a.node),
  ]);
  return (entry) => entry.category !== 'node' && entry.category !== 'agent' && blind.has(entry.node);
}

/**
 * Ciclo di controllo: legge i dati di ogni server, ne valuta la salute, aggiorna avvisi e storico
 * e manda le notifiche. `collectors` cambia solo nei test (server Proxmox finti).
 */
export function createPoller({
  config,
  thresholds = null,
  servers,
  alerts,
  diskRadar,
  events,
  maintenance,
  systemIssues,
  metrics,
  sla,
  reports,
  notifySettings,
  notifier,
  heartbeat,
  digest,
  collectors = COLLECTORS,
}) {
  const currentThresholds = () => (thresholds?.get ? thresholds.get() : config.thresholds);
  /** Ultimo snapshot per server (in memoria). */
  const snapshots = new Map();
  /** Ultimo contatore OOM-Kill osservato per nodo: rileva solo nuovi eventi OOM senza falsi allarmi storici. */
  const oomBaseline = new Map();
  /** Eventi OOM recenti tenuti visibili per 30 minuti così non si auto-risolvono dopo 30 secondi. */
  const oomActive = new Map();
  const OOM_WINDOW_MS = 30 * 60 * 1000;
  /** Controlli in corso + coalescing (al massimo 1 controllo attivo + 1 in coda per server). */
  const inFlight = new Map();
  const pendingRerun = new Set();
  const API_CONCURRENCY = 12;
  let running = false;
  let pollCount = 0;
  let lastPollAt = null;
  let lastPollDurationMs = null;

  /** Modalità agent: i dati arrivano dalla sede; offline se nessun nodo ha inviato di recente. */
  async function collectFromAgents(server, snap) {
    const received = reports.getNodeReports(server.id).filter((r) => r.api);
    snap.agentNodes = received.map(({ node, receivedAt, stale, agentVersion }) => ({
      node,
      receivedAt,
      stale,
      agentVersion,
    }));
    snap.outdatedAgents = received.filter((r) => isOutdated(r.agentVersion)).map((r) => r.node);
    if (!received.length) {
      snap.awaitingAgent = true;
      throw new Error("In attesa del primo invio: installa l'agent sul server della sede");
    }
    const last = received
      .map((r) => r.receivedAt)
      .sort()
      .at(-1);
    snap.lastReportAt = last;
    const fresh = received.filter((r) => !r.stale);
    if (!fresh.length) {
      throw new Error(
        `nessun dato dal ${fmtTime(last)} (server spento o connessione internet della sede assente)`,
      );
    }
    const api = createReportApi(fresh);
    return collectors[server.type](server, { api, nodeName: fresh[0].node });
  }

  /** Modalità api: ProxPulse interroga direttamente le API Proxmox del server. */
  async function collectFromApi(server) {
    const api = createClient(server, { timeoutMs: config.requestTimeoutMs });
    try {
      return await collectors[server.type](server, { api });
    } finally {
      api.close();
    }
  }

  async function inspect(server, { history }) {
    const snap = emptySnapshot(server);
    try {
      const data =
        server.mode === 'agent' ? await collectFromAgents(server, snap) : await collectFromApi(server);
      Object.assign(snap, data, { reachable: true });
      if (server.mode === 'agent') snap.latencyMs = null;
    } catch (err) {
      snap.error = err.message || String(err);
    }
    if (
      snap.reachable &&
      (!Array.isArray(snap.nodes) ||
        !Array.isArray(snap.disks) ||
        !Array.isArray(snap.pools) ||
        !Array.isArray(snap.storages))
    ) {
      throw new Error('struttura dati del collector non valida');
    }
    snap.lastCheck = new Date().toISOString();
    const nodeReports = reports.getNodeReports(server.id);
    if (snap.disks.length && nodeReports.length) attachDiskSmart(snap.disks, nodeReports);
    const freshReports = nodeReports.filter((r) => !r.stale);
    snap.ups = freshReports.filter((r) => r.ups).map((r) => ({ node: r.node, ...r.ups }));
    snap.passports = freshReports.filter((r) => r.passport).map((r) => ({ node: r.node, ...r.passport }));
    snap.network = freshReports
      .filter((r) => r.network && (r.network.nics?.length || r.network.bonds?.length))
      .map((r) => ({ node: r.node, nics: r.network.nics || [], bonds: r.network.bonds || [] }));
    snap.ntp = freshReports.filter((r) => r.ntp).map((r) => ({ node: r.node, ...r.ntp }));
    snap.lvmThin = freshReports.flatMap((r) => (r.lvmThin || []).map((t) => ({ node: r.node, ...t })));
    snap.services = freshReports.flatMap((r) => (r.services || []).map((svc) => ({ node: r.node, ...svc })));
    snap.agentPerf = freshReports.filter((r) => r.agentPerf).map((r) => ({ node: r.node, ...r.agentPerf }));
    const oomEvents = [];
    if (history) {
      const nowMs = Date.now();
      for (const r of freshReports) {
        if (typeof r.oomKills !== 'number') continue;
        const oomKey = `${server.id}|${r.node}`;
        const prev = oomBaseline.get(oomKey);
        if (prev !== undefined && r.oomKills > prev) {
          const added = r.oomKills - prev;
          const existing = oomActive.get(oomKey);
          const totalDelta = existing && existing.expiresAt > nowMs ? existing.delta + added : added;
          oomActive.set(oomKey, {
            node: r.node,
            delta: totalDelta,
            total: r.oomKills,
            expiresAt: nowMs + OOM_WINDOW_MS,
          });
          alerts.recordEvent({
            kind: 'oom_kill',
            severity: 'critical',
            category: 'node',
            serverId: server.id,
            server: fullName(server),
            node: r.node,
            message: `OOM-Killer Linux attivato su ${r.node} (+${added} ${added === 1 ? 'processo/VM terminato' : 'processi/VM terminati'} per RAM esaurita)`,
          });
        }
        oomBaseline.set(oomKey, r.oomKills);
        const curOom = oomActive.get(oomKey);
        if (curOom) {
          if (curOom.expiresAt > nowMs) {
            oomEvents.push({ node: curOom.node, delta: curOom.delta, total: curOom.total });
          } else {
            oomActive.delete(oomKey);
          }
        }
      }
    }
    snap.oomEvents = oomEvents;
    snap.nodeSystems = freshReports.map((r) => ({
      node: r.node,
      kernel: r.kernel || '',
      kernelLatest: r.kernelLatest || '',
      rebootRequired: Boolean(r.rebootRequired),
      system: r.system || '',
    }));
    snap.hwraid = enrichMdadm(reports.getHwRaid(server.id), snap.disks);
    snap.backupIgnore = server.backupIgnore || [];
    const srvThresholds = effectiveThresholds(currentThresholds(), server);
    if (history && snap.reachable) {
      metrics.record(server.id, snap);
      snap.forecasts = metrics.spaceForecasts(server.id);
      if (diskRadar) {
        const { radar, swapEvents } = diskRadar.observe(server, snap, srvThresholds);
        snap.diskRadar = radar;
        for (const ev of swapEvents) alerts.recordEvent(ev);
      }
    }
    const { status, issues } = evaluate(snap, srvThresholds);
    snap.status = status;
    snap.issues = issues;
    if (history) sla?.record(server.id, snap);
    return snap;
  }

  /**
   * Controlla un server e ne valuta lo stato. Con `history` (le sedi vere, non le prove del form)
   * registra anche lo storico di spazio e usura e calcola le previsioni di riempimento.
   * Non lancia errori: se il controllo fallisce per un imprevisto (dati mai visti, un difetto di
   * ProxPulse) il server risulta non verificabile e lo si vede tra gli avvisi, gli altri proseguono.
   */
  async function checkServer(server, { history = false } = {}) {
    try {
      return await inspect(server, { history });
    } catch (err) {
      log.error(`[poller] controllo di "${server.name}" non riuscito:`, err.stack || err);
      const snap = emptySnapshot(server);
      snap.error = `errore interno di ProxPulse durante il controllo (${err.message})`;
      snap.lastCheck = new Date().toISOString();
      return Object.assign(snap, evaluate(snap, effectiveThresholds(currentThresholds(), server)));
    }
  }

  /** Esegue `update` in modo serializzato e coalescente per singolo server, verificando che esista ancora. */
  function update(server) {
    const prev = inFlight.get(server.id) || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(async () => {
        const latest = servers.getServerWithSecret(server.id);
        if (!latest || latest.enabled === false) return [];
        const snap = await checkServer(latest, { history: true });
        // Ricontrolla dopo l'await: se il server è stato eliminato o disattivato nel frattempo non ricreare fantasmi
        const stillThere = servers.getServer(server.id);
        if (!stillThere || stillThere.enabled === false) return [];
        const alertEvents = alerts.trackIssues(
          {
            id: server.id,
            name: fullName(stillThere),
            site: stillThere.site || '',
            tags: Array.isArray(stillThere.tags) ? stillThere.tags : [],
          },
          snap.issues,
          {
            unseen: unseenCheck(snap),
            muted: maintenance.inMaintenance(server.id),
            flappingChecks: config.demoMode ? 1 : currentThresholds().flappingChecks || 1,
          },
        );
        snapshots.set(server.id, snap);
        events?.emit('overview', { serverId: server.id });
        return alertEvents;
      });
    const tracked = next.finally(() => {
      if (inFlight.get(server.id) === tracked) {
        inFlight.delete(server.id);
        if (pendingRerun.delete(server.id)) recheck(server.id);
      }
    });
    inFlight.set(server.id, tracked);
    return next;
  }

  /** Esegue `fn` su `items` con al massimo `limit` chiamate simultanee. */
  async function mapLimited(items, limit, fn) {
    if (!items.length) return [];
    const results = new Array(items.length);
    let idx = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (idx < items.length) {
        const i = idx++;
        results[i] = await fn(items[i]);
      }
    });
    await Promise.all(workers);
    return results;
  }

  async function pollAll() {
    if (running) return;
    running = true;
    const startedMs = Date.now();
    try {
      const enabled = servers.listServersWithSecrets().filter((s) => s.enabled !== false);
      const ids = new Set(enabled.map((s) => s.id));
      for (const id of snapshots.keys()) if (!ids.has(id)) forget(id);
      const safeUpdate = (s) =>
        update(s).catch((err) => {
          log.error(`[poller] "${s.name}":`, err.stack || err);
          return [];
        });
      // Agent in memoria subito in parallelo; modalità API limitata a 12 connessioni simultanee
      const agentServers = enabled.filter((s) => s.mode === 'agent');
      const apiServers = enabled.filter((s) => s.mode !== 'agent');
      const [checkedAgents, checkedApi] = await Promise.all([
        Promise.all(agentServers.map(safeUpdate)),
        mapLimited(apiServers, API_CONCURRENCY, safeUpdate),
      ]);
      const checked = [...checkedAgents, ...checkedApi];
      // Auto-monitoraggio spazio disco della VPS centrale ProxPulse (solo in produzione/non-demo)
      if (!config.demoMode && systemIssues) {
        const vps = readVpsHealth(config.dataDir);
        if (vps.disk && vps.disk.usedPct >= 95) {
          systemIssues.setSystemIssue('vps-disk', {
            severity: 'critical',
            category: 'proxpulse',
            link: '/updates',
            message: `Spazio disco della VPS ProxPulse quasi esaurito (${vps.disk.usedPct}% occupato): libera spazio o rimuovi vecchi backup`,
          });
        } else if (vps.disk && vps.disk.usedPct >= 85) {
          systemIssues.setSystemIssue('vps-disk', {
            severity: 'warning',
            category: 'proxpulse',
            link: '/updates',
            message: `Spazio disco della VPS ProxPulse elevato (${vps.disk.usedPct}% occupato)`,
          });
        } else {
          systemIssues.setSystemIssue('vps-disk', null);
        }
      }
      const events = checked.flat();
      events.push(
        ...systemIssues.trackSystemIssues(),
        ...alerts.releaseMaintenance(maintenance.inMaintenance),
        ...alerts.dueReminders(notifySettings.reminderHours(), new Date(), maintenance.inMaintenance),
      );
      const siteOutages = detectSiteOutages([...snapshots.values()]);
      await notifier.notify(events, { siteOutages });
      heartbeat.beat();
      digest?.maybeSend().catch((err) => log.warn('[digest]', err.message));
    } catch (err) {
      log.error('[poller]', err.stack || err);
    } finally {
      pollCount++;
      lastPollAt = new Date().toISOString();
      lastPollDurationMs = Math.max(0, Date.now() - startedMs);
      running = false;
    }
  }

  /** Ricontrolla subito un server e ne restituisce lo stato (null se non esiste o è disattivato). */
  async function pollOne(id) {
    const server = servers.getServerWithSecret(id);
    if (!server || server.enabled === false) return null;
    const events = await update(server);
    notifier.notify(events).catch((err) => log.error('[notify]', err.message));
    return snapshots.get(id);
  }

  /** Fa ripartire il controllo di un server senza attenderne l'esito (coalescente per cluster). */
  function recheck(id) {
    if (inFlight.has(id)) {
      pendingRerun.add(id);
      return;
    }
    pollOne(id).catch((err) => log.error('[poller]', err.stack || err));
  }

  function forget(id) {
    pendingRerun.delete(id);
    snapshots.delete(id);
    alerts.forgetServer(id);
    const prefix = `${id}|`;
    for (const k of oomBaseline.keys()) if (k.startsWith(prefix)) oomBaseline.delete(k);
    for (const k of oomActive.keys()) if (k.startsWith(prefix)) oomActive.delete(k);
  }

  const getSnapshot = (id) => snapshots.get(id) || null;
  const getStats = () => ({
    running,
    pollCount,
    lastPollAt,
    lastPollDurationMs,
    inFlightCount: inFlight.size,
    snapshotsCount: snapshots.size,
  });

  function start() {
    pollAll();
    const timer = setInterval(pollAll, config.pollIntervalSec * 1000);
    return () => clearInterval(timer);
  }

  /** Rivaluta subito tutti i server attivi (es. dopo cambio soglie dal pannello). */
  function recheckAll() {
    for (const s of servers.listServers()) {
      if (s.enabled !== false) recheck(s.id);
    }
  }

  return {
    checkServer,
    pollAll,
    pollOne,
    recheck,
    recheckAll,
    forget,
    getSnapshot,
    getStats,
    start,
  };
}
