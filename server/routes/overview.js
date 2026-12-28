import { Router } from 'express';
import { bySeverity } from '../../shared/severity.js';
import { summarize } from '../core/summary.js';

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

export function overviewRoutes({
  config,
  servers,
  poller,
  alerts,
  events,
  maintenance,
  reports,
  notifySettings,
  sla,
}) {
  const r = Router();
  const { getActiveIssues, getHistory, acknowledge, withAlertState, inStartupGrace } = alerts;

  r.get('/events', (req, res) => events.subscribe(req, res));

  r.get('/overview', (_req, res) => {
    const snaps = servers
      .listServers()
      .map((s) => poller.getSnapshot(s.id) || placeholder(s, reports.getHwRaid(s.id)));
    const inMaintenance = maintenance.getMaintenance();
    res.json({
      generatedAt: new Date().toISOString(),
      pollIntervalSec: config.pollIntervalSec,
      thresholds: config.thresholds,
      summary: summarize(
        snaps.filter((s) => !s.pending),
        config.thresholds,
      ),
      servers: snaps.map((s) => ({
        ...s,
        issues: s.pending ? s.issues : withAlertState(s.id, s.issues),
        maintenanceUntil: inMaintenance[s.id]?.until || null,
        recurringMaintenance: maintenance.activeScheduleFor?.(s.id) || null,
        sla: sla ? sla.summary(s.id) : null,
      })),
      issues: getActiveIssues().sort(bySeverity),
    });
  });

  r.get('/alerts', (_req, res) => {
    const ns = notifySettings?.getPublicSettings?.();
    const activeChannels = ns ? ['telegram', 'email', 'webhook'].filter((ch) => ns[ch]?.enabled) : [];
    // starting: appena partito, ProxPulse non apre ancora avvisi (aspetta i dati di tutte le sedi)
    res.json({
      active: getActiveIssues().sort(bySeverity),
      history: getHistory(),
      starting: inStartupGrace(),
      activeChannels,
    });
  });

  /** Presa in carico di un problema: niente più promemoria finché resta aperto. */
  r.post('/alerts/ack', (req, res) => {
    const key = req.body?.key;
    if (typeof key !== 'string' || !acknowledge(key, req.body?.on !== false))
      return res.status(404).json({ error: 'Problema non più attivo' });
    events?.emit('alerts');
    res.json({ ok: true });
  });

  return r;
}
