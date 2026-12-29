import { monitorEventLoopDelay } from 'node:perf_hooks';
import { AGENT_VERSION } from '../agent/report.js';
import { agentFleet } from './agents.js';
import { readVpsHealth } from './vps-health.js';
import { summarize } from './summary.js';

const toMs = (ns) => (Number.isFinite(ns) && ns >= 0 ? Number((ns / 1e6).toFixed(2)) : 0);

/**
 * Autodiagnostica live della VPS ProxPulse e generatore di pacchetto diagnostico sanitizzato.
 * Non include MAI password, hash, token API/agent, chiavi private, email, indirizzi IP o nomi di dominio/host.
 */
export function createDiagnostics({
  config,
  release,
  servers,
  reports,
  poller,
  alerts,
  events,
  thresholds,
  access,
  twoFactor,
  viewerTokens,
  apiKeys,
  backups,
  offsite,
  agentUpdates,
  maintenance,
}) {
  const elHistogram = monitorEventLoopDelay({ resolution: 20 });
  elHistogram.enable();

  function eventLoopLagMs() {
    const mean = toMs(elHistogram.mean);
    const p95 = toMs(elHistogram.percentile(95));
    const max = toMs(elHistogram.max);
    return { mean, p95, max };
  }

  function collect() {
    const mem = process.memoryUsage();
    const vps = readVpsHealth(config.dataDir);
    const allServers = servers.listServers();
    const snaps = allServers.map((s) => poller.getSnapshot(s.id)).filter(Boolean);
    const activeThresholds = thresholds?.get ? thresholds.get() : config.thresholds;
    const summary = summarize(snaps, activeThresholds);
    const fleet = agentFleet({ servers, reports, poller, agentUpdates });
    const allNodes = fleet.servers.flatMap((s) => s.nodes);
    const auto = backups.autoBackupStatus();
    const backupFiles = backups.listBackupFiles();
    const off = offsite.getPublicOffsite();
    const rel = release.status ? release.status() : {};
    const sites = new Set(allServers.map((s) => (s.site || '').trim().toLowerCase()).filter(Boolean));
    const tagsUsed = new Set(allServers.flatMap((s) => (Array.isArray(s.tags) ? s.tags : [])));

    const statusCounts = { ok: 0, warning: 0, critical: 0, offline: 0, pending: 0, disabled: 0 };
    for (const s of allServers) {
      if (s.enabled === false) {
        statusCounts.disabled++;
        continue;
      }
      const st = poller.getSnapshot(s.id)?.status || 'pending';
      statusCounts[st] = (statusCounts[st] || 0) + 1;
    }

    const lag = eventLoopLagMs();
    const diskWarn = vps.disk && vps.disk.status !== 'ok';
    const lagWarn = lag.p95 >= 120;
    const overallStatus =
      vps.disk?.status === 'critical' || lag.p95 >= 300 ? 'critical' : diskWarn || lagWarn ? 'warning' : 'ok';

    return {
      schemaVersion: 1,
      sanitized: true,
      generatedAt: new Date().toISOString(),
      status: overallStatus,
      app: {
        version: rel.currentVersion || process.env.npm_package_version || '1.0.0',
        commit: rel.currentCommit || null,
        agentVersion: AGENT_VERSION,
        demoMode: Boolean(config.demoMode),
        production: Boolean(config.production),
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        uptimeSec: Math.round(process.uptime()),
      },
      runtime: {
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        heapTotalBytes: mem.heapTotal,
        externalBytes: mem.external,
        eventLoopLagMs: lag,
      },
      storage: {
        disk: vps.disk,
      },
      poller: poller.getStats ? poller.getStats() : null,
      sse: {
        connectedClients: events?.count ? events.count() : 0,
      },
      fleet: {
        totalServers: allServers.length,
        enabledServers: allServers.filter((s) => s.enabled !== false).length,
        sitesCount: sites.size,
        agentMode: allServers.filter((s) => s.mode === 'agent').length,
        apiMode: allServers.filter((s) => s.mode !== 'agent').length,
        pveServers: allServers.filter((s) => s.type === 'pve').length,
        pbsServers: allServers.filter((s) => s.type === 'pbs').length,
        tagsUsedCount: tagsUsed.size,
        customThresholdServersCount: allServers.filter(
          (s) => s.thresholdOverrides && Object.keys(s.thresholdOverrides).length > 0,
        ).length,
        statusCounts,
        healthScore: summary.healthScore ?? null,
        totalNodes: allNodes.length,
        outdatedAgents: allNodes.filter((n) => n.state === 'outdated').length,
        staleAgents: allNodes.filter((n) => n.state === 'stale').length,
        activeIssues: alerts.getActiveIssues().length,
        historyEventsCount: alerts.getHistory().length,
      },
      features: {
        ipRestricted: Boolean(access?.describe?.('127.0.0.1')?.restricted),
        twoFactorEnabled: Boolean(twoFactor?.isEnabled?.()),
        viewerTokensCount: viewerTokens?.list ? viewerTokens.list().length : 0,
        apiKeysCount: apiKeys?.list ? apiKeys.list().length : 0,
        autoBackupEnabled: auto.enabled,
        backupFilesCount: backupFiles.length,
        lastBackupAt: backupFiles[0]?.createdAt || null,
        offsiteWebdav: Boolean(off.webdav?.enabled),
        offsiteEmail: Boolean(off.email?.enabled),
        agentSigningActive: Boolean(fleet.signing.key && fleet.signing.signed),
        recurringMaintenanceCount: maintenance?.listSchedules ? maintenance.listSchedules().length : 0,
        logFormat: String(process.env.LOG_FORMAT || 'text').toLowerCase() === 'json' ? 'json' : 'text',
        logLevel: String(process.env.LOG_LEVEL || 'info').toLowerCase(),
      },
      thresholds: activeThresholds,
      // Riepilogo anonimo per server (solo contatori e tempi, zero nomi, IP o credenziali)
      anonymousServers: allServers.map((s, idx) => {
        const snap = poller.getSnapshot(s.id);
        return {
          index: idx + 1,
          type: s.type,
          mode: s.mode,
          profile: s.profile || 'full',
          enabled: s.enabled !== false,
          hasCustomThresholds: Boolean(s.thresholdOverrides && Object.keys(s.thresholdOverrides).length),
          tagsCount: Array.isArray(s.tags) ? s.tags.length : 0,
          status: snap?.status || (s.enabled === false ? 'disabled' : 'pending'),
          reachable: Boolean(snap?.reachable),
          latencyMs: snap?.latencyMs ?? null,
          nodesCount: snap?.nodes?.length || 0,
          disksCount: snap?.disks?.length || 0,
          poolsCount: snap?.pools?.length || 0,
          storagesCount: snap?.storages?.length || 0,
          issuesCount: snap?.issues?.length || 0,
        };
      }),
    };
  }

  function stop() {
    elHistogram.disable();
  }

  return { collect, stop };
}
