import express, { Router } from 'express';
import { parseAgentReport } from '../agent/report.js';
import { SCRIPTS_DIR } from '../agent/scripts.js';
import { describeReport } from '../agent/describe.js';
import { EnrollmentError } from '../core/enrollment.js';
import { clientKey, createFailureLimiter, createThrottle } from '../security/rate-limit.js';
import { log } from '../lib/log.js';
import { AGENT_MOVE_KEY } from '../core/settings.js';

const MINUTE = 60 * 1000;

/**
 * Script di installazione dell'agent e firma dell'agent: pubblici, non contengono segreti.
 * La firma c'è solo se è stata caricata dal pannello ed è valida per lo script di questa versione.
 */
export function agentScriptRoutes({ agentUpdates }) {
  const r = Router();
  for (const name of ['install.sh', 'proxpulse-agent.sh']) {
    r.get(`/agent/${name}`, (_req, res) => {
      res.type('text/x-shellscript; charset=utf-8').setHeader('Cache-Control', 'no-store');
      res.sendFile(name, { root: SCRIPTS_DIR });
    });
  }
  r.get('/agent/proxpulse-agent.sh.sig', (_req, res) => {
    const signature = agentUpdates.signature();
    res.type('text/plain; charset=utf-8').setHeader('Cache-Control', 'no-store');
    if (!signature) return res.status(404).send("Questa versione dell'agent non è firmata.\n");
    res.send(signature);
  });
  return r;
}

/**
 * Endpoint su cui gli agent inviano i report. Autenticato con il token del server (`ppa_...`)
 * oppure, al primo collegamento con il comando unico di sede, con il token della sede (`pps_...`).
 * Controllato prima di leggere il corpo della richiesta: chi non ha un token valido non fa lavorare
 * il server. Ogni nodo può inviare al massimo un report ogni 5 secondi.
 *
 * Token errati ripetuti dallo stesso IP vengono rifiutati senza altri controlli per 30 minuti.
 * Un token valido passa sempre: gli altri server della stessa sede (stesso IP pubblico) non
 * restano fuori perché uno di loro usa un token vecchio.
 */
export function agentReportRoutes({
  servers,
  enrollment,
  reports,
  settings,
  agentUpdates,
  onReport,
  throttleMs = 5000,
}) {
  const r = Router();
  const badTokens = createFailureLimiter({ max: 10, windowMs: 15 * MINUTE, blockMs: 30 * MINUTE });
  const throttle = createThrottle(throttleMs);
  // Pre-parse burst guard per token+IP: consente raffiche legittime di cluster multi-nodo, blocca flood di 8 MB
  const burstWindow = new Map();
  const BURST_WINDOW_MS = 10_000;
  const BURST_MAX = 40;

  function allowBurst(key) {
    if (throttleMs <= 0) return true;
    const now = Date.now();
    if (burstWindow.size > 5000) {
      for (const [k, v] of burstWindow) if (now - v.start > BURST_WINDOW_MS) burstWindow.delete(k);
    }
    const cur = burstWindow.get(key);
    if (!cur || now - cur.start > BURST_WINDOW_MS) {
      burstWindow.set(key, { start: now, count: 1 });
      return true;
    }
    if (cur.count >= BURST_MAX) return false;
    cur.count++;
    return true;
  }

  function authenticate(req, res, next) {
    res.type('text/plain; charset=utf-8');
    const token = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const server = servers.findServerByAgentToken(token);
    if (server) {
      if (!allowBurst(`srv|${server.id}|${clientKey(req.ip)}`))
        return res.status(429).send('Troppi report simultanei: riprova tra qualche secondo.\n');
      req.agentServer = server;
      return next();
    }
    const siteEnroll = enrollment?.findByToken(token);
    if (siteEnroll) {
      if (!allowBurst(`enroll|${siteEnroll.site}|${clientKey(req.ip)}`))
        return res.status(429).send('Troppi report simultanei: riprova tra qualche secondo.\n');
      req.siteEnrollment = siteEnroll;
      return next();
    }
    const key = clientKey(req.ip);
    if (badTokens.blockedFor(key))
      return res.status(429).send('Troppi tentativi con token errati: riprova più tardi.\n');
    badTokens.fail(key);
    log.security('agent_token_rejected', req.ip);
    res
      .status(401)
      .send('Token non valido, scaduto o rigenerato: copia di nuovo il comando dal pannello ProxPulse.\n');
  }

  r.post('/agent/report', authenticate, express.text({ type: () => true, limit: '8mb' }), (req, res) => {
    if (typeof req.body !== 'string' || !req.body.startsWith('===PP:meta===')) {
      return res.status(400).send('Report non valido.\n');
    }

    const report = parseAgentReport(req.body);
    let server = req.agentServer;
    let enrolled = false;

    if (req.siteEnrollment) {
      if (!throttle.allow(`enroll|${req.siteEnrollment.site}|${report.node}`))
        return res.status(429).send('Report troppo frequenti.\n');
      try {
        const result = enrollment.enroll(req.siteEnrollment, report);
        server = result.server;
        enrolled = result.created;
        res.set('X-ProxPulse-Token', result.token);
        log.info(
          `[agent] nodo "${report.node}" ${enrolled ? 'registrato come nuovo server' : 'associato a'} "${server.name}" (sede "${req.siteEnrollment.site}")`,
        );
      } catch (err) {
        const msg = err instanceof EnrollmentError ? err.message : 'Registrazione non riuscita.';
        return res.status(409).send(`✗ ${msg}\n`);
      }
    } else if (!throttle.allow(`${server.id}|${report.node}`)) {
      return res.status(429).send('Report troppo frequenti.\n');
    }

    const conflict = reports.reportConflict(server.id, report);
    if (conflict) {
      log.warn(`[agent] report del nodo ${report.node} rifiutato per "${server.name}"`);
      return res.status(409).send(`✗ ${conflict}\n`);
    }
    if (server.mode === 'agent' && report.product && report.product !== server.type) {
      servers.setServerType(server.id, report.product);
      server.type = report.product;
    }
    const entry = reports.storeReport(server.id, report);
    onReport(server.id);
    // migrazione: l'agent prova il nuovo indirizzo e, se lo accetta, lo salva al posto di questo
    const moveTo = settings.get(AGENT_MOVE_KEY);
    if (moveTo) res.set('X-ProxPulse-Move-To', moveTo);
    // aggiornamento chiesto dal pannello: il nodo lo installa solo se la firma è quella della sua chiave
    const update = agentUpdates.offer(server.id, report);
    if (update) res.set('X-ProxPulse-Update', String(update));
    res.send(describeReport(server, entry, { enrolled }));
  });
  return r;
}
