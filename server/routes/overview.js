import crypto from 'node:crypto';
import { Router } from 'express';
import { bySeverity } from '../../shared/severity.js';
import { summarize } from '../core/summary.js';
import { detectSiteOutages } from '../core/site-outage.js';

/** Server non ancora controllato (appena aggiunto o disattivato). */
const placeholder = (s, hwraid) => ({
  id: s.id,
  name: s.name,
  site: s.site || '',
  type: s.type,
  mode: s.mode,
  profile: s.profile || 'full',
  host: s.host || null,
  port: s.port || null,
  guiUrl: s.guiUrl || '',
  bmcUrl: s.bmcUrl || '',
  notes: s.notes || '',
  tags: Array.isArray(s.tags) ? s.tags : [],
  thresholdOverrides: s.thresholdOverrides || null,
  enabled: s.enabled,
  pending: true,
  reachable: false,
  status: s.enabled === false ? 'disabled' : 'pending',
  eol: null,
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
  guestList: [],
  hwraid,
  issues: [],
});

const siteMatches = (siteA, siteB) =>
  String(siteA || '')
    .trim()
    .toLowerCase() ===
  String(siteB || '')
    .trim()
    .toLowerCase();

export function overviewRoutes({
  config,
  thresholds,
  servers,
  poller,
  alerts,
  events,
  maintenance,
  reports,
  notifySettings,
  sla,
  auth,
}) {
  const r = Router();
  const { getActiveIssues, getHistory, acknowledge, withAlertState, inStartupGrace } = alerts;
  const curThresholds = () => (thresholds?.get ? thresholds.get() : config.thresholds);
  const requireAdmin = auth?.requireAdmin || ((_req, _res, next) => next());
  const requireReadOnlyOrAdmin = auth?.requireReadOnlyOrAdmin || ((_req, _res, next) => next());

  r.get('/events', (req, res) => events.subscribe(req, res));

  r.get('/overview', (req, res) => {
    const actor = req.actor || { role: 'admin', site: null };
    const scopedSite = actor.role === 'readonly' && actor.site ? actor.site : null;
    const allList = servers.listServers();
    const visibleList = scopedSite ? allList.filter((s) => siteMatches(s.site, scopedSite)) : allList;
    const visibleIds = scopedSite ? new Set(visibleList.map((s) => s.id)) : null;

    const snaps = visibleList.map((s) => poller.getSnapshot(s.id) || placeholder(s, reports.getHwRaid(s.id)));
    const inMaintenance = maintenance.getMaintenance();
    const activeThresholds = curThresholds();
    const allIssues = getActiveIssues()
      .filter((i) => !visibleIds || (i.serverId && visibleIds.has(i.serverId)))
      .sort(bySeverity);

    const stablePayload = {
      pollIntervalSec: config.pollIntervalSec,
      thresholds: activeThresholds,
      summary: summarize(
        snaps.filter((s) => !s.pending),
        activeThresholds,
      ),
      siteOutages: detectSiteOutages(snaps),
      servers: snaps.map((s) => ({
        ...s,
        issues: s.pending ? s.issues : withAlertState(s.id, s.issues),
        maintenanceUntil: inMaintenance[s.id]?.until || null,
        recurringMaintenance: maintenance.activeScheduleFor?.(s.id) || null,
        sla: sla ? sla.summary(s.id) : null,
      })),
      issues: allIssues,
    };

    // ETag debole sul contenuto deterministico (senza generatedAt): 304 Not Modified risparmia fino al 90% di traffico in 4G
    const hash = crypto
      .createHash('sha1')
      .update(`${actor.role || 'admin'}|${scopedSite || ''}|`)
      .update(JSON.stringify(stablePayload))
      .digest('hex')
      .slice(0, 20);
    const etag = `W/"${hash}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (req.get('if-none-match') === etag) return res.status(304).end();

    res.json({ generatedAt: new Date().toISOString(), ...stablePayload });
  });

  r.get('/alerts', requireReadOnlyOrAdmin, (req, res) => {
    const actor = req.actor || { role: 'admin', site: null };
    const scopedSite = actor.role === 'readonly' && actor.site ? actor.site : null;
    const visibleIds = scopedSite
      ? new Set(
          servers
            .listServers()
            .filter((s) => siteMatches(s.site, scopedSite))
            .map((s) => s.id),
        )
      : null;
    const ns = notifySettings?.getPublicSettings?.();
    const activeChannels = ns ? ['telegram', 'email', 'webhook'].filter((ch) => ns[ch]?.enabled) : [];
    // starting: appena partito, ProxPulse non apre ancora avvisi (aspetta i dati di tutte le sedi)
    res.json({
      active: getActiveIssues()
        .filter((i) => !visibleIds || (i.serverId && visibleIds.has(i.serverId)))
        .sort(bySeverity),
      history: getHistory().filter((e) => !visibleIds || (e.serverId && visibleIds.has(e.serverId))),
      starting: inStartupGrace(),
      activeChannels,
    });
  });

  /** Presa in carico di un problema: riservata all'amministratore. */
  r.post('/alerts/ack', requireAdmin, (req, res) => {
    const key = req.body?.key;
    if (typeof key !== 'string' || !acknowledge(key, req.body?.on !== false))
      return res.status(404).json({ error: 'Problema non più attivo' });
    events?.emit('alerts');
    res.json({ ok: true });
  });

  return r;
}
