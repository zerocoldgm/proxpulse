import { Router } from 'express';
import { listServers } from '../core/servers.js';
import { getSnapshot } from '../core/poller.js';
import { getActiveIssues, getHistory, acknowledge, withAlertState } from '../core/alerts.js';
import { getMaintenance } from '../core/maintenance.js';
import { SEVERITY } from '../core/health.js';
import { summarize } from '../core/summary.js';
import { getHwRaid } from '../agent/reports.js';
import { config } from '../config.js';

const bySeverity = (a, b) => SEVERITY[b.severity] - SEVERITY[a.severity];

/** Server non ancora controllato (appena aggiunto o disattivato). */
const placeholder = (s) => ({
  id: s.id,
  name: s.name,
  type: s.type,
  mode: s.mode,
  host: s.host || null,
  port: s.port || null,
  enabled: s.enabled,
  pending: true,
  reachable: false,
  status: s.enabled === false ? 'disabled' : 'pending',
  nodes: [],
  disks: [],
  pools: [],
  storages: [],
  hwraid: getHwRaid(s.id),
  issues: [],
});

export function overviewRoutes() {
  const r = Router();

  r.get('/overview', (_req, res) => {
    const snaps = listServers().map((s) => getSnapshot(s.id) || placeholder(s));
    const maintenance = getMaintenance();
    res.json({
      generatedAt: new Date().toISOString(),
      pollIntervalSec: config.pollIntervalSec,
      thresholds: config.thresholds,
      summary: summarize(snaps.filter((s) => !s.pending)),
      servers: snaps.map((s) => ({
        ...s,
        issues: s.pending ? s.issues : withAlertState(s.id, s.issues),
        maintenanceUntil: maintenance[s.id]?.until || null,
      })),
      issues: getActiveIssues().sort(bySeverity),
    });
  });

  r.get('/alerts', (_req, res) => {
    res.json({ active: getActiveIssues().sort(bySeverity), history: getHistory() });
  });

  /** Presa in carico di un problema: niente più promemoria finché resta aperto. */
  r.post('/alerts/ack', (req, res) => {
    const key = req.body?.key;
    if (typeof key !== 'string' || !acknowledge(key, req.body?.on !== false))
      return res.status(404).json({ error: 'Problema non più attivo' });
    res.json({ ok: true });
  });

  return r;
}
