import { Router } from 'express';
import { validateServer, effectiveThresholds } from '../core/servers.js';
import { EnrollmentError } from '../core/enrollment.js';
import { ThresholdsError } from '../core/thresholds.js';
import { AGENT_VERSION, isOutdated } from '../agent/report.js';
import { fullName } from '../../shared/servers.js';

const notFound = (res) => res.status(404).json({ error: 'Server non trovato' });

const fmtDuration = (min) => {
  const m = Number(min);
  if (m >= 1440 && m % 1440 === 0) return `${m / 1440} ${m === 1440 ? 'giorno' : 'giorni'}`;
  if (m >= 60 && m % 60 === 0) return `${m / 60} ${m === 60 ? 'ora' : 'ore'}`;
  return `${m} minuti`;
};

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

export function serverRoutes({
  config,
  thresholds,
  servers,
  enrollment,
  poller,
  alerts,
  events,
  reports,
  maintenance,
  metrics,
  lifecycle,
  agentUpdates,
  sla,
  audit,
  auth,
}) {
  const r = Router();
  const curThresholds = () => (thresholds?.get ? thresholds.get() : config.thresholds);
  const requireAdmin = auth?.requireAdmin || ((_req, _res, next) => next());
  const requireReadOnlyOrAdmin = auth?.requireReadOnlyOrAdmin || ((_req, _res, next) => next());
  const canViewServer = (req, server) => {
    const actor = req.actor || { role: 'admin', site: null };
    if (actor.role === 'admin') return true;
    if (actor.role !== 'readonly') return false;
    if (!actor.site) return true;
    return (
      String(server.site || '')
        .trim()
        .toLowerCase() === actor.site.trim().toLowerCase()
    );
  };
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

  r.get('/servers', requireAdmin, (_req, res) => {
    res.json(listServers().map((s) => ({ ...s, agentNodes: agentNodes(reports, s.id) })));
  });

  r.get('/servers/:id', requireReadOnlyOrAdmin, (req, res) => {
    const server = getServer(req.params.id);
    if (!server || !canViewServer(req, server)) return notFound(res);
    res.json({
      server,
      snapshot: getSnapshot(server.id),
      thresholds: effectiveThresholds(curThresholds(), server),
      maintenance: getMaintenance()[server.id] || null,
      recurringMaintenance: maintenance.activeScheduleFor?.(server.id) || null,
      sla: sla ? sla.summary(server.id) : null,
      events: alerts
        .getHistory()
        .filter((e) => e.serverId === server.id)
        .slice(0, 20),
    });
  });

  /** Storico di spazio, CPU, RAM, temperatura dischi e usura SSD (range: 14d o 1y). */
  r.get('/servers/:id/metrics', requireReadOnlyOrAdmin, (req, res) => {
    const server = getServer(req.params.id);
    if (!server || !canViewServer(req, server)) return notFound(res);
    const range = req.query.range === '1y' ? '1y' : '14d';
    res.json({ range, series: metrics.getMetrics(req.params.id, range), thresholds: curThresholds() });
  });

  /** Soglie dinamiche di monitoraggio e guardia anti-flapping. */
  r.get('/thresholds', requireAdmin, (_req, res) => {
    res.json({
      thresholds: curThresholds(),
      defaults: thresholds?.defaults || config.thresholds,
      presets: thresholds?.presets || {},
    });
  });

  r.put('/thresholds', requireAdmin, (req, res) => {
    if (!thresholds) return res.status(400).json({ error: 'Soglie dinamiche non disponibili' });
    try {
      const saved = thresholds.save(req.body);
      audit?.record({
        action: 'thresholds_updated',
        detail: `Soglie aggiornate (storage ${saved.storageWarn}/${saved.storageCrit}%, temp ${saved.diskTempWarn}/${saved.diskTempCrit}°C, anti-flapping ${saved.flappingChecks}x)`,
        ip: req.ip,
        severity: 'info',
      });
      poller.recheckAll?.();
      events?.emit('overview');
      res.json({ thresholds: saved, defaults: thresholds.defaults, presets: thresholds.presets });
    } catch (err) {
      if (err instanceof ThresholdsError) return res.status(400).json({ error: err.message });
      throw err;
    }
  });

  r.post('/thresholds/reset', requireAdmin, (req, res) => {
    if (!thresholds) return res.status(400).json({ error: 'Soglie dinamiche non disponibili' });
    const saved = thresholds.reset();
    audit?.record({
      action: 'thresholds_reset',
      detail: 'Soglie di monitoraggio ripristinate ai valori predefiniti',
      ip: req.ip,
      severity: 'info',
    });
    poller.recheckAll?.();
    events?.emit('overview');
    res.json({ thresholds: saved, defaults: thresholds.defaults, presets: thresholds.presets });
  });

  // Tutte le rotte successive sono operazioni amministrative
  r.use(requireAdmin);

  r.post('/servers', (req, res) => {
    const { errors, value } = validateServer(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });
    const server = createServer(value);
    recheck(server.id);
    events?.emit('overview');
    res.status(201).json(server);
  });

  r.put('/servers/:id', (req, res) => {
    const existing = getServer(req.params.id);
    if (!existing) return notFound(res);
    const { errors, value } = validateServer(req.body, existing);
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });
    const server = updateServer(existing.id, value);
    // Azzera lo stato e gli avvisi solo se cambia il tipo di connessione o viene disattivato;
    // modifiche di note, URL GUI/BMC o nome mantengono intatti firstSeen e ackedAt.
    const connectionChanged =
      server.enabled === false ||
      server.mode !== existing.mode ||
      server.type !== existing.type ||
      (server.host || '') !== (existing.host || '') ||
      (server.port || 0) !== (existing.port || 0);
    if (connectionChanged) forget(server.id);
    if (server.enabled !== false) recheck(server.id);
    events?.emit('overview');
    res.json(server);
  });

  r.delete('/servers/:id', (req, res) => {
    if (!lifecycle.removeServer(req.params.id)) return notFound(res);
    events?.emit('overview');
    res.status(204).end();
  });

  /** Rinomina una sede: { from, to }. Con il nome di un'altra sede, le due vengono unite. */
  r.put('/sites', (req, res) => {
    const targetKey = String(req.body?.to || '')
      .trim()
      .toLowerCase();
    const moved = renameSite(req.body?.from, req.body?.to);
    if (moved === null) return res.status(400).json({ error: 'Nome della sede obbligatorio' });
    if (!moved) return res.status(404).json({ error: 'Sede non trovata' });
    enrollment.renameSite(req.body?.from, req.body?.to);
    maintenance.renameSite?.(req.body?.from, req.body?.to);
    for (const s of listServers()) {
      if (s.enabled !== false && (s.site || '').toLowerCase() === targetKey) recheck(s.id);
    }
    events?.emit('overview');
    res.json({ moved });
  });

  /** Manutenzione su tutta una sede: silenzia le notifiche di tutti i server della sede in un click. */
  r.post('/sites/maintenance', (req, res) => {
    const site = String(req.body?.site || '').trim();
    if (!site) return res.status(400).json({ error: 'Nome della sede obbligatorio' });
    const matching = listServers().filter((s) => (s.site || '').toLowerCase() === site.toLowerCase());
    if (!matching.length) return res.status(404).json({ error: 'Sede non trovata' });
    try {
      let last = null;
      for (const s of matching) {
        last = startMaintenance(s.id, req.body?.minutes);
        alerts.recordEvent({
          kind: 'maintenance_start',
          severity: 'info',
          category: 'maintenance',
          serverId: s.id,
          server: fullName(s),
          message: `Manutenzione sede "${site}" avviata (${fmtDuration(req.body?.minutes)})`,
        });
      }
      events?.emit('overview');
      res.json({ count: matching.length, maintenance: last });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  r.delete('/sites/maintenance', (req, res) => {
    const site = String(req.body?.site ?? req.query?.site ?? '').trim();
    if (!site) return res.status(400).json({ error: 'Nome della sede obbligatorio' });
    const matching = listServers().filter((s) => (s.site || '').toLowerCase() === site.toLowerCase());
    if (!matching.length) return res.status(404).json({ error: 'Sede non trovata' });
    for (const s of matching) {
      endMaintenance(s.id);
      alerts.recordEvent({
        kind: 'maintenance_end',
        severity: 'info',
        category: 'maintenance',
        serverId: s.id,
        server: fullName(s),
        message: `Manutenzione sede "${site}" terminata: notifiche riattivate`,
      });
      recheck(s.id);
    }
    events?.emit('overview');
    res.json({ count: matching.length });
  });

  /** Token di registrazione attivi per sede (senza segreti). */
  r.get('/sites/enrollments', (_req, res) => {
    res.json({ enrollments: enrollment.list(), updateKey: agentUpdates.key() });
  });

  /** Crea, aggiorna o rigenera il comando unico di registrazione per una sede. */
  r.post('/sites/enrollment', (req, res) => {
    try {
      const data = enrollment.issue(req.body?.site, {
        ttlHours: req.body?.ttlHours === undefined ? 24 : req.body.ttlHours,
        profile: req.body?.profile,
        regenerate: Boolean(req.body?.regenerate),
      });
      res.json({ ...data, updateKey: agentUpdates.key() });
    } catch (err) {
      if (err instanceof EnrollmentError) return res.status(400).json({ error: err.message });
      throw err;
    }
  });

  /** Disattiva il comando di registrazione di una sede (i server già collegati restano attivi). */
  r.delete('/sites/enrollment', (req, res) => {
    const site = req.body?.site ?? req.query?.site;
    if (typeof site !== 'string' || !site.trim())
      return res.status(400).json({ error: 'Nome della sede obbligatorio' });
    enrollment.revoke(site);
    res.json({ ok: true });
  });

  r.post('/servers/:id/refresh', async (req, res) => {
    const snap = await pollOne(req.params.id);
    if (!snap) return notFound(res);
    res.json(snap);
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
    const server = getServer(req.params.id);
    if (!server) return notFound(res);
    try {
      const m = startMaintenance(server.id, req.body?.minutes);
      alerts.recordEvent({
        kind: 'maintenance_start',
        severity: 'info',
        category: 'maintenance',
        serverId: server.id,
        server: fullName(server),
        message: `Manutenzione avviata: notifiche silenziate per ${fmtDuration(req.body?.minutes)}`,
      });
      events?.emit('overview');
      res.json({ maintenance: m });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  r.delete('/servers/:id/maintenance', (req, res) => {
    const server = getServer(req.params.id);
    if (!server) return notFound(res);
    endMaintenance(server.id);
    alerts.recordEvent({
      kind: 'maintenance_end',
      severity: 'info',
      category: 'maintenance',
      serverId: server.id,
      server: fullName(server),
      message: 'Manutenzione terminata: notifiche riattivate',
    });
    recheck(server.id);
    events?.emit('overview');
    res.json({ maintenance: null });
  });

  /** Prova un collegamento diretto (modalità api) con i dati del form, senza salvarlo. */
  r.post('/servers/test', async (req, res) => {
    const body = { ...(req.body || {}), mode: 'api' };
    const existing = body.id ? getServerWithSecret(String(body.id)) : null;
    if (existing && !body.tokenSecret) {
      // Impedisce di inoltrare il token salvato verso un host, porta, utente o TLS degradato diverso
      const sameHost = String(body.host || '').trim() === String(existing.host || '').trim();
      const samePort = Number(body.port || existing.port) === Number(existing.port);
      const sameTokenId = String(body.tokenId || '').trim() === String(existing.tokenId || '').trim();
      const sameTls =
        Boolean(body.verifyTls ?? existing.verifyTls) === Boolean(existing.verifyTls) &&
        String(body.tlsFingerprint ?? existing.tlsFingerprint ?? '')
          .trim()
          .toLowerCase() ===
          String(existing.tlsFingerprint || '')
            .trim()
            .toLowerCase();
      if (!sameHost || !samePort || !sameTokenId || !sameTls) {
        return res.status(400).json({
          error: 'Inserisci di nuovo il segreto del token per provare un host o parametri TLS diversi',
        });
      }
      body.tokenSecret = existing.tokenSecret;
    }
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
      // con una chiave di firma il comando può attivare sul nodo l'aggiornamento dal pannello
      updateKey: agentUpdates.key(),
      staleMin: curThresholds().agentStaleMin,
    });
  });

  /** Finestre di manutenzione ricorrenti (es. ogni domenica 02:00-05:00 su una sede o tutta la flotta). */
  r.get('/maintenance/schedules', (_req, res) => {
    res.json({ schedules: maintenance.listSchedules?.() || [] });
  });

  r.post('/maintenance/schedules', (req, res) => {
    try {
      const created = maintenance.addSchedule(req.body);
      audit?.record({
        action: 'maintenance_schedule_added',
        detail: `Nuova finestra ricorrente "${created.label}" (${created.from}–${created.to})`,
        ip: req.ip,
        severity: 'info',
      });
      events?.emit('overview');
      res.status(201).json({ schedule: created, schedules: maintenance.listSchedules() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  r.delete('/maintenance/schedules/:id', (req, res) => {
    if (!maintenance.removeSchedule?.(req.params.id))
      return res.status(404).json({ error: 'Finestra ricorrente non trovata' });
    events?.emit('overview');
    res.json({ schedules: maintenance.listSchedules() });
  });

  r.post('/servers/:id/agent/token', (req, res) => {
    const server = getServer(req.params.id);
    const token = regenerateAgentToken(req.params.id);
    if (!token) return notFound(res);
    audit?.record({
      action: 'agent_token_rotated',
      detail: `Rigenerato token agent per ${server ? fullName(server) : req.params.id}`,
      ip: req.ip,
      severity: 'warning',
    });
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
