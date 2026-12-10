import express, { Router } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findServerByAgentToken, setServerType } from '../core/servers.js';
import { parseAgentReport } from '../agent/report.js';
import { storeReport, reportConflict } from '../agent/reports.js';
import { describeReport } from '../agent/describe.js';
import { createFailureLimiter, createThrottle } from '../security/rate-limit.js';
import { log } from '../lib/log.js';
import { getSetting } from '../core/settings.js';
import { AGENT_MOVE_KEY } from './backup.js';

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
 * Endpoint su cui gli agent inviano i report. Autenticato con il token dell'agent (uno per server).
 * Token errati ripetuti bloccano l'IP; ogni nodo può inviare al massimo un report ogni 5 secondi.
 */
export function agentReportRoutes({ onReport }) {
  const r = Router();
  const badTokens = createFailureLimiter({ max: 10, windowMs: 15 * MINUTE, blockMs: 30 * MINUTE });
  const throttle = createThrottle(5000);

  r.post('/agent/report', express.text({ type: () => true, limit: '8mb' }), (req, res) => {
    res.type('text/plain; charset=utf-8');
    const ip = req.ip;
    if (badTokens.blockedFor(ip))
      return res.status(429).send('Troppi tentativi con token errati: riprova più tardi.\n');

    const token = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const server = findServerByAgentToken(token);
    if (!server) {
      badTokens.fail(ip);
      log.security('agent_token_rejected', ip);
      return res
        .status(401)
        .send('Token non valido o rigenerato: copia di nuovo il comando dal pannello ProxPulse.\n');
    }
    if (typeof req.body !== 'string' || !req.body.startsWith('===PP:meta===')) {
      return res.status(400).send('Report non valido.\n');
    }

    const report = parseAgentReport(req.body);
    if (!throttle.allow(`${server.id}|${report.node}`))
      return res.status(429).send('Report troppo frequenti.\n');

    const conflict = reportConflict(server.id, report);
    if (conflict) {
      log.warn(
        `[agent] report rifiutato da ${report.node} per "${server.name}": comando del server sbagliato`,
      );
      return res.status(409).send(`✗ ${conflict}\n`);
    }
    if (server.mode === 'agent' && report.product && report.product !== server.type) {
      setServerType(server.id, report.product);
      server.type = report.product;
    }
    const entry = storeReport(server.id, report);
    onReport(server.id);
    // migrazione: l'agent prova il nuovo indirizzo e, se lo accetta, lo salva al posto di questo
    const moveTo = getSetting(AGENT_MOVE_KEY);
    if (moveTo) res.set('X-ProxPulse-Move-To', moveTo);
    res.send(describeReport(server, entry));
  });
  return r;
}
