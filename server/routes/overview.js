import { Router } from 'express';
import { listServers } from '../core/servers.js';
import { getSnapshot } from '../core/poller.js';
import { getActiveIssues, getHistory } from '../core/alerts.js';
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
    res.json({
      generatedAt: new Date().toISOString(),
      pollIntervalSec: config.pollIntervalSec,
      thresholds: config.thresholds,
      summary: summarize(snaps.filter((s) => !s.pending)),
      servers: snaps,
      issues: getActiveIssues().sort(bySeverity),
    });
  });

  r.get('/alerts', (_req, res) => {
    res.json({ active: getActiveIssues().sort(bySeverity), history: getHistory() });
  });

  return r;
}
