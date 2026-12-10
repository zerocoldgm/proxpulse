import express, { Router } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAgentReport } from '../agent/report.js';
import { describeReport } from '../agent/describe.js';
import { clientKey, createFailureLimiter, createThrottle } from '../security/rate-limit.js';
import { log } from '../lib/log.js';
import { AGENT_MOVE_KEY } from '../core/settings.js';

const scriptsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../agent/scripts');
const MINUTE = 60 * 1000;

/** Script di installazione dell'agent: pubblici, non contengono segreti. */
export function agentScriptRoutes() {
  const r = Router();
  for (const name of ['install.sh', 'proxpulse-agent.sh']) {
    r.get(`/agent/${name}`, (_req, res) => {
      res.type('text/x-shellscript; charset=utf-8').setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(scriptsDir, name));
    });
  }
  return r;
}

/**
 * Endpoint su cui gli agent inviano i report. Autenticato con il token dell'agent (uno per server),
 * controllato prima di leggere il corpo della richiesta: chi non ha un token non fa lavorare il server.
 * Ogni nodo può inviare al massimo un report ogni 5 secondi.
 *
 * Token errati ripetuti dallo stesso IP vengono rifiutati senza altri controlli per 30 minuti.
 * Un token valido passa sempre: gli altri server della stessa sede (stesso IP pubblico) non
 * restano fuori perché uno di loro usa un token vecchio.
 */
export function agentReportRoutes({ servers, reports, settings, onReport }) {
  const r = Router();
  const badTokens = createFailureLimiter({ max: 10, windowMs: 15 * MINUTE, blockMs: 30 * MINUTE });
  const throttle = createThrottle(5000);

  function authenticate(req, res, next) {
    res.type('text/plain; charset=utf-8');
    const token = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const server = servers.findServerByAgentToken(token);
    if (server) {
      req.agentServer = server;
      return next();
    }
    const key = clientKey(req.ip);
    if (badTokens.blockedFor(key))
      return res.status(429).send('Troppi tentativi con token errati: riprova più tardi.\n');
    badTokens.fail(key);
    log.security('agent_token_rejected', req.ip);
    res
      .status(401)
      .send('Token non valido o rigenerato: copia di nuovo il comando dal pannello ProxPulse.\n');
  }

  r.post('/agent/report', authenticate, express.text({ type: () => true, limit: '8mb' }), (req, res) => {
    const server = req.agentServer;
    if (typeof req.body !== 'string' || !req.body.startsWith('===PP:meta===')) {
      return res.status(400).send('Report non valido.\n');
    }

    const report = parseAgentReport(req.body);
    if (!throttle.allow(`${server.id}|${report.node}`))
      return res.status(429).send('Report troppo frequenti.\n');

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
    res.send(describeReport(server, entry));
  });
  return r;
}
