import { Router } from 'express';
import { agentFleet } from '../core/agents.js';
import { readVpsHealth } from '../core/vps-health.js';

/**
 * Aggiornamenti del server ProxPulse (VPS): completamente separati dalla gestione degli agent dei nodi.
 * Espone stato release GitHub, changelog, checklist di sicurezza pre-aggiornamento e cronologia versioni.
 */
export function updateRoutes({
  release,
  backups,
  offsite,
  config,
  servers,
  reports,
  poller,
  agentUpdates,
  diagnostics,
}) {
  const r = Router();

  const buildPayload = (rel) => {
    const auto = backups.autoBackupStatus();
    const files = backups.listBackupFiles();
    const off = offsite.getPublicOffsite();
    const fleet = agentFleet({ servers, reports, poller, agentUpdates });
    const allNodes = fleet.servers.flatMap((s) => s.nodes);
    const outdatedNodes = allNodes.filter((n) => n.state === 'outdated').length;
    const readyServers = fleet.servers.filter((s) => s.canUpdate && !s.updateRequestedAt).length;

    return {
      release: rel,
      history: release.history(),
      preflight: {
        production: config.production,
        uptimeSec: Math.round(process.uptime()),
        autoBackup: {
          enabled: auto.enabled,
          lastBackupAt: files[0]?.createdAt || null,
          count: files.length,
        },
        offsite: {
          enabled: Boolean(off.webdav?.enabled || off.email?.enabled),
          webdav: Boolean(off.webdav?.enabled),
          email: Boolean(off.email?.enabled),
        },
        agents: {
          latest: fleet.latest,
          totalNodes: allNodes.length,
          outdatedNodes,
          readyServers,
          signingActive: Boolean(fleet.signing.key && fleet.signing.signed),
        },
        vps: readVpsHealth(config.dataDir),
      },
    };
  };

  r.get('/updates', async (_req, res) => {
    const rel = await release.check({ force: false });
    res.json(buildPayload(rel));
  });

  r.post('/updates/check', async (_req, res) => {
    const rel = await release.check({ force: true });
    res.json(buildPayload(rel));
  });

  r.get('/system/diagnostics', (_req, res) => {
    if (!diagnostics) return res.status(404).json({ error: 'Diagnostica non disponibile' });
    res.setHeader('Cache-Control', 'no-store');
    res.json(diagnostics.collect());
  });

  r.post('/system/diagnostics/download', (_req, res) => {
    if (!diagnostics) return res.status(404).json({ error: 'Diagnostica non disponibile' });
    const bundle = diagnostics.collect();
    const day = new Date().toISOString().slice(0, 10);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="proxpulse-diagnostics-${day}.json"`);
    res.type('application/json').send(`${JSON.stringify(bundle, null, 2)}\n`);
  });

  return r;
}
