import { Router } from 'express';
import { validateServer } from '../core/servers.js';
import { agentFleet } from '../core/agents.js';
import { AGENT_VERSION, isOutdated } from '../agent/report.js';

const notFound = (res) => res.status(404).json({ error: 'Server non trovato' });

/** Nodi che inviano report (per la colonna "Agent" e il pannello di collegamento). */
const agentNodes = (reports, id) =>
  reports.getNodeReports(id).map((r) => ({
    node: r.node,
    receivedAt: r.receivedAt,
    stale: r.stale,
    agentVersion: r.agentVersion,
    outdated: isOutdated(r.agentVersion),
    product: r.product,
    tools: r.hw.tools,
    controllers: r.hw.controllers.length,
    arrays: r.hw.arrays.length,
    problems: [...r.hw.arrays, ...r.hw.drives, ...r.hw.controllers].filter((x) => x.health !== 'ok').length,
    missingTools: r.hw.missingTools,
  }));

export function serverRoutes({ config, servers, poller, reports, maintenance, metrics, lifecycle }) {
  const r = Router();
  const {
    listServers,
    getServer,
    getServerWithSecret,
    createServer,
    updateServer,
    setBackupIgnore,
    renameSite,
    getAgentToken,
    regenerateAgentToken,
  } = servers;
  const { checkServer, getSnapshot, pollOne, recheck, forget } = poller;
  const { startMaintenance, endMaintenance, getMaintenance } = maintenance;

  r.get('/servers', (_req, res) => {
    res.json(listServers().map((s) => ({ ...s, agentNodes: agentNodes(reports, s.id) })));
  });

  r.get('/servers/:id', (req, res) => {
    const server = getServer(req.params.id);
    if (!server) return notFound(res);
    res.json({
      server,
      snapshot: getSnapshot(server.id),
      thresholds: config.thresholds,
      maintenance: getMaintenance()[server.id] || null,
    });
  });

  r.post('/servers', (req, res) => {
    const { errors, value } = validateServer(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });
    const server = createServer(value);
    recheck(server.id);
    res.status(201).json(server);
  });

  r.put('/servers/:id', (req, res) => {
    const existing = getServer(req.params.id);
    if (!existing) return notFound(res);
    const { errors, value } = validateServer(req.body, existing);
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });
    const server = updateServer(existing.id, value);
    forget(server.id);
    recheck(server.id);
    res.json(server);
  });

  r.delete('/servers/:id', (req, res) => {
    if (!lifecycle.removeServer(req.params.id)) return notFound(res);
    res.status(204).end();
  });

  /** Rinomina una sede: { from, to }. Con il nome di un'altra sede, le due vengono unite. */
  r.put('/sites', (req, res) => {
    const moved = renameSite(req.body?.from, req.body?.to);
    if (moved === null) return res.status(400).json({ error: 'Nome della sede obbligatorio' });
    if (!moved) return res.status(404).json({ error: 'Sede non trovata' });
    for (const s of listServers()) if (s.enabled !== false) recheck(s.id);
    res.json({ moved });
  });

  r.post('/servers/:id/refresh', async (req, res) => {
    const snap = await pollOne(req.params.id);
    if (!snap) return notFound(res);
    res.json(snap);
  });

  /** Storico di spazio e usura per i grafici (range: 14d o 1y). */
  r.get('/servers/:id/metrics', (req, res) => {
    if (!getServer(req.params.id)) return notFound(res);
    const range = req.query.range === '1y' ? '1y' : '14d';
    res.json({ range, series: metrics.getMetrics(req.params.id, range), thresholds: config.thresholds });
  });

  /** Esclude o riammette una VM/CT dal controllo dei backup. */
  r.put('/servers/:id/backup-ignore', (req, res) => {
    const list = setBackupIgnore(req.params.id, req.body?.vmid, req.body?.ignore !== false);
    if (!list) return res.status(400).json({ error: 'Server o VM non valida' });
    recheck(req.params.id);
    res.json({ backupIgnore: list });
  });

  /** Manutenzione: notifiche del server silenziate per `minutes` minuti. */
  r.post('/servers/:id/maintenance', (req, res) => {
    if (!getServer(req.params.id)) return notFound(res);
    try {
      res.json({ maintenance: startMaintenance(req.params.id, req.body?.minutes) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  r.delete('/servers/:id/maintenance', (req, res) => {
    if (!getServer(req.params.id)) return notFound(res);
    endMaintenance(req.params.id);
    recheck(req.params.id);
    res.json({ maintenance: null });
  });

  /** Prova un collegamento diretto (modalità api) con i dati del form, senza salvarlo. */
  r.post('/servers/test', async (req, res) => {
    const body = { ...(req.body || {}), mode: 'api' };
    const existing = body.id ? getServerWithSecret(String(body.id)) : null;
    if (existing && !body.tokenSecret) body.tokenSecret = existing.tokenSecret;
    const { errors, value } = validateServer(body);
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });
    const snap = await checkServer({ id: `test-${Date.now()}`, ...value });
    res.json({
      ok: snap.reachable,
      error: snap.error,
      version: snap.version,
      latencyMs: snap.latencyMs,
      nodes: snap.nodes.length,
      disks: snap.disks.length,
      pools: snap.pools.length,
      warnings: snap.warnings,
    });
  });

  r.get('/servers/:id/agent', (req, res) => {
    const server = getServer(req.params.id);
    if (!server) return notFound(res);
    res.json({
      token: getAgentToken(server.id),
      nodes: agentNodes(reports, server.id),
      latest: AGENT_VERSION,
      staleMin: config.thresholds.agentStaleMin,
    });
  });

  /** Stato e versione dell'agent su ogni nodo di ogni server. */
  r.get('/agents', (_req, res) => {
    res.json(agentFleet({ servers, poller, reports }));
  });

  r.post('/servers/:id/agent/token', (req, res) => {
    const token = regenerateAgentToken(req.params.id);
    if (!token) return notFound(res);
    res.json({ token });
  });

  r.delete('/servers/:id/agent/nodes/:node', (req, res) => {
    if (!getServer(req.params.id)) return notFound(res);
    reports.removeNodeReport(req.params.id, req.params.node);
    recheck(req.params.id);
    res.status(204).end();
  });

  return r;
}
