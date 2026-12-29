import { Router } from 'express';
import { summarize } from '../core/summary.js';
import { clientKey, createFailureLimiter } from '../security/rate-limit.js';
import { log } from '../lib/log.js';

const promEscape = (v) =>
  String(v ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/"/g, '\\"');

const promLabels = (obj) => {
  const parts = Object.entries(obj).map(([k, v]) => `${k}="${promEscape(v)}"`);
  return parts.length ? `{${parts.join(',')}}` : '';
};

const SEVERITY_NUM = { ok: 0, pending: 0, disabled: 0, warning: 1, critical: 2, offline: 3 };

/**
 * Endpoint di integrazione in sola lettura autenticati tramite Bearer API Key (`ppk_...`):
 *  - `GET /api/v1/status`: stato strutturato e stabile della flotta (JSON versionato)
 *  - `GET /metrics`: metriche in formato standard Prometheus / Grafana / OpenMetrics
 *
 * Non espongono mai password, token interni, IP di gestione o credenziali.
 * Montati prima del filtro IP del pannello così Prometheus/Uptime Kuma possono fare scraping
 * solo se muniti di una chiave API valida (con blocco automatico dopo tentativi errati).
 */
export function integrationRoutes({ apiKeys, servers, poller, alerts, maintenance, thresholds, config }) {
  const r = Router();
  const limiter = createFailureLimiter({
    max: 15,
    windowMs: 10 * 60 * 1000,
    blockMs: 15 * 60 * 1000,
  });

  function requireApiKey(req, res, next) {
    res.setHeader('Cache-Control', 'no-store');
    if (!apiKeys) return res.status(401).json({ error: 'Chiave API non configurata' });
    const key = clientKey(req.ip);
    const waitMs = limiter.blockedFor(key);
    if (waitMs > 0) {
      res.setHeader('Retry-After', String(Math.ceil(waitMs / 1000)));
      return res.status(429).json({ error: 'Troppi tentativi con chiave API non valida' });
    }
    const header = String(req.get('authorization') || '');
    const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
    const rawKey = m ? m[1] : '';
    const valid = rawKey ? apiKeys.verify(rawKey) : null;
    if (!valid) {
      limiter.fail(key);
      log.security('api_key_rejected', req.ip);
      res.setHeader('WWW-Authenticate', 'Bearer realm="ProxPulse API"');
      return res.status(401).json({ error: 'Chiave API mancante o non valida' });
    }
    limiter.reset(key);
    req.apiKey = valid;
    next();
  }

  function buildFleetState() {
    const activeThresholds = thresholds?.get ? thresholds.get() : config.thresholds;
    const allServers = servers.listServers();
    const snaps = allServers.map((s) => ({ server: s, snap: poller.getSnapshot(s.id) }));
    const readySnaps = snaps.map((x) => x.snap).filter(Boolean);
    const summary = summarize(readySnaps, activeThresholds);
    const activeIssues = alerts.getActiveIssues();
    return { activeThresholds, snaps, summary, activeIssues };
  }

  r.get('/api/v1/status', requireApiKey, (_req, res) => {
    const { snaps, summary, activeIssues } = buildFleetState();
    const outServers = snaps.map(({ server: s, snap }) => {
      const nodes = snap?.nodes || [];
      const disks = snap?.disks || [];
      const pools = snap?.pools || [];
      const hwArrays = (snap?.hwraid || []).flatMap((h) => h.arrays || []);
      const certs = snap?.certs || [];
      const temps = disks.map((d) => d.temp).filter((v) => typeof v === 'number');
      const certDays = certs.map((c) => c.daysLeft).filter((v) => typeof v === 'number');
      return {
        id: s.id,
        site: s.site || '',
        name: s.name,
        type: s.type,
        mode: s.mode,
        profile: s.profile || 'full',
        tags: Array.isArray(s.tags) ? s.tags : [],
        enabled: s.enabled !== false,
        status: snap?.status || (s.enabled === false ? 'disabled' : 'pending'),
        reachable: Boolean(snap?.reachable),
        inMaintenance: Boolean(maintenance?.inMaintenance?.(s.id)),
        lastCheck: snap?.lastCheck || null,
        nodes: {
          online: nodes.filter((n) => n.online).length,
          total: nodes.length,
        },
        disks: {
          total: disks.length,
          failed: disks.filter((d) => d.health === 'FAILED').length,
          maxTempC: temps.length ? Math.max(...temps) : null,
        },
        raid: {
          pools: pools.length,
          degradedPools: pools.filter((p) => p.health && p.health !== 'ONLINE').length,
          hwArrays: hwArrays.length,
          hwDegraded: hwArrays.filter((a) => a.health !== 'ok').length,
        },
        certs: {
          minDaysLeft: certDays.length ? Math.min(...certDays) : null,
        },
        issues: (snap?.issues || []).map((i) => ({
          severity: i.severity,
          category: i.category,
          node: i.node || null,
          message: i.message,
        })),
      };
    });

    res.json({
      apiVersion: 1,
      generatedAt: new Date().toISOString(),
      healthScore: summary.healthScore ?? 100,
      summary,
      activeAlertsCount: activeIssues.length,
      servers: outServers,
    });
  });

  r.get('/metrics', requireApiKey, (_req, res) => {
    const { snaps, summary, activeIssues } = buildFleetState();
    const lines = [];
    const emitHeader = (name, type, help) => {
      lines.push(`# HELP ${name} ${help}`);
      lines.push(`# TYPE ${name} ${type}`);
    };
    const emit = (name, labels, value) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) return;
      lines.push(`${name}${labels ? promLabels(labels) : ''} ${value}`);
    };

    emitHeader('proxpulse_up', 'gauge', 'ProxPulse server availability (always 1 when responding).');
    emit('proxpulse_up', null, 1);

    emitHeader('proxpulse_health_score', 'gauge', 'Overall fleet health score (0-100).');
    emit('proxpulse_health_score', null, summary.healthScore ?? 100);

    emitHeader(
      'proxpulse_server_up',
      'gauge',
      'Whether a monitored Proxmox server is reachable (1) or not (0).',
    );
    for (const { server: s, snap } of snaps) {
      if (s.enabled === false) continue;
      emit(
        'proxpulse_server_up',
        { server_id: s.id, site: s.site || '', server: s.name, type: s.type },
        snap?.reachable ? 1 : 0,
      );
    }

    emitHeader(
      'proxpulse_server_severity',
      'gauge',
      'Numeric server severity (0=ok, 1=warning, 2=critical, 3=offline).',
    );
    for (const { server: s, snap } of snaps) {
      if (s.enabled === false) continue;
      const st = snap?.status || 'pending';
      emit(
        'proxpulse_server_severity',
        { server_id: s.id, site: s.site || '', server: s.name, type: s.type },
        SEVERITY_NUM[st] ?? 0,
      );
    }

    emitHeader('proxpulse_nodes_online', 'gauge', 'Number of online Proxmox nodes per server.');
    emitHeader('proxpulse_nodes_total', 'gauge', 'Total Proxmox nodes per server.');
    for (const { server: s, snap } of snaps) {
      if (!snap?.reachable) continue;
      const nodes = snap.nodes || [];
      const base = { server_id: s.id, site: s.site || '', server: s.name, type: s.type };
      emit('proxpulse_nodes_online', base, nodes.filter((n) => n.online).length);
      emit('proxpulse_nodes_total', base, nodes.length);
    }

    emitHeader('proxpulse_disk_temp_celsius', 'gauge', 'Physical disk temperature in Celsius.');
    emitHeader('proxpulse_disk_wearout_percent', 'gauge', 'SSD remaining life percentage (0-100).');
    emitHeader('proxpulse_disk_smart_ok', 'gauge', 'Disk SMART health status (1=ok, 0=failed).');
    for (const { server: s, snap } of snaps) {
      if (!snap?.reachable) continue;
      for (const d of snap.disks || []) {
        const lbl = {
          server_id: s.id,
          site: s.site || '',
          server: s.name,
          node: d.node || '',
          device: d.devpath || '',
        };
        if (typeof d.temp === 'number') emit('proxpulse_disk_temp_celsius', lbl, d.temp);
        if (typeof d.wearout === 'number') emit('proxpulse_disk_wearout_percent', lbl, d.wearout);
        emit('proxpulse_disk_smart_ok', lbl, d.health === 'FAILED' ? 0 : 1);
      }
    }

    emitHeader(
      'proxpulse_raid_healthy',
      'gauge',
      'RAID/ZFS/Ceph health status (1=healthy, 0=degraded/faulted).',
    );
    for (const { server: s, snap } of snaps) {
      if (!snap?.reachable) continue;
      for (const p of snap.pools || []) {
        emit(
          'proxpulse_raid_healthy',
          {
            server_id: s.id,
            site: s.site || '',
            server: s.name,
            node: p.node || '',
            kind: 'zfs',
            name: p.name,
          },
          p.health === 'ONLINE' ? 1 : 0,
        );
      }
      if (snap.ceph) {
        emit(
          'proxpulse_raid_healthy',
          {
            server_id: s.id,
            site: s.site || '',
            server: s.name,
            node: 'cluster',
            kind: 'ceph',
            name: 'ceph',
          },
          snap.ceph.health === 'HEALTH_OK' ? 1 : 0,
        );
      }
      for (const h of snap.hwraid || []) {
        for (const a of h.arrays || []) {
          emit(
            'proxpulse_raid_healthy',
            {
              server_id: s.id,
              site: s.site || '',
              server: s.name,
              node: h.node || '',
              kind: a.controller === 'md' ? 'mdadm' : 'hwraid',
              name: a.name || a.key || 'array',
            },
            a.health === 'ok' ? 1 : 0,
          );
        }
      }
    }

    emitHeader('proxpulse_storage_used_ratio', 'gauge', 'Storage/datastore used ratio (0.0 to 1.0).');
    for (const { server: s, snap } of snaps) {
      if (!snap?.reachable) continue;
      for (const st of snap.storages || []) {
        if (typeof st.used === 'number' && typeof st.total === 'number' && st.total > 0) {
          emit(
            'proxpulse_storage_used_ratio',
            {
              server_id: s.id,
              site: s.site || '',
              server: s.name,
              node: st.node || '',
              storage: st.name || '',
            },
            Number((st.used / st.total).toFixed(4)),
          );
        }
      }
    }

    emitHeader(
      'proxpulse_cert_days_remaining',
      'gauge',
      'Days remaining until node TLS certificate expires.',
    );
    for (const { server: s, snap } of snaps) {
      if (!snap?.reachable) continue;
      for (const c of snap.certs || []) {
        if (typeof c.daysLeft === 'number') {
          emit(
            'proxpulse_cert_days_remaining',
            { server_id: s.id, site: s.site || '', server: s.name, node: c.node || '' },
            c.daysLeft,
          );
        }
      }
    }

    emitHeader(
      'proxpulse_alerts_active',
      'gauge',
      'Number of currently active ProxPulse alerts by severity.',
    );
    const sevCounts = { offline: 0, critical: 0, warning: 0, info: 0 };
    for (const a of activeIssues) {
      if (a.severity in sevCounts) sevCounts[a.severity]++;
    }
    for (const [severity, count] of Object.entries(sevCounts)) {
      emit('proxpulse_alerts_active', { severity }, count);
    }

    res.type('text/plain; version=0.0.4; charset=utf-8').send(`${lines.join('\n')}\n`);
  });

  return r;
}
