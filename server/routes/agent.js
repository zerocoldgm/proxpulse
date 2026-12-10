import express, { Router } from 'express';
import path from 'node:path';
import { parseAgentReport } from '../agent/report.js';
import { SCRIPTS_DIR } from '../agent/scripts.js';
import { describeReport } from '../agent/describe.js';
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
      res.sendFile(path.join(SCRIPTS_DIR, name));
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
 * Endpoint su cui gli agent inviano i report. Autenticato con il token dell'agent (uno per server),
 * controllato prima di leggere il corpo della richiesta: chi non ha un token non fa lavorare il server.
 * Ogni nodo può inviare al massimo un report ogni 5 secondi.
 *
 * Token errati ripetuti dallo stesso IP vengono rifiutati senza altri controlli per 30 minuti.
 * Un token valido passa sempre: gli altri server della stessa sede (stesso IP pubblico) non
 * restano fuori perché uno di loro usa un token vecchio.
 */
export function agentReportRoutes({ servers, reports, settings, agentUpdates, onReport, throttleMs = 5000 }) {
  const r = Router();
  const badTokens = createFailureLimiter({ max: 10, windowMs: 15 * MINUTE, blockMs: 30 * MINUTE });
  const throttle = createThrottle(throttleMs);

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
    // aggiornamento chiesto dal pannello: il nodo lo installa solo se la firma è quella della sua chiave
    const update = agentUpdates.offer(server.id, report);
    if (update) res.set('X-ProxPulse-Update', String(update));
    res.send(describeReport(server, entry));
  });
  return r;
}
