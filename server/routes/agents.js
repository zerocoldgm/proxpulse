import { Router } from 'express';
import { agentFleet } from '../core/agents.js';
import { AgentUpdateError } from '../core/agent-updates.js';
import { log } from '../lib/log.js';

/** Pagina Agent: stato degli agent dei nodi Proxmox, chiave/firma Ed25519 e aggiornamento remoto. */
export function agentFleetRoutes({ servers, reports, poller, agentUpdates, audit, auth }) {
  const r = Router();
  const state = () => agentFleet({ servers, reports, poller, agentUpdates });
  /** Esegue la modifica e risponde con il nuovo stato; un dato non valido diventa un errore 400. */
  const change = (res, action) => {
    try {
      action();
    } catch (err) {
      if (err instanceof AgentUpdateError) return res.status(400).json({ error: err.message });
      throw err;
    }
    res.json(state());
  };

  r.get('/agents', (_req, res) => res.json(state()));

  /** Chiave pubblica di firma: finirà nei comandi di installazione, quindi serve di nuovo la password. */
  r.put('/agents/signing-key', auth.requirePassword, (req, res) =>
    change(res, () => {
      agentUpdates.setKey(req.body?.key);
      log.security('agent_signing_key_changed', req.ip);
      audit?.record({
        action: 'agent_signing_key_changed',
        detail: 'Chiave pubblica Ed25519 di firma agent aggiornata',
        ip: req.ip,
        severity: 'warning',
      });
    }),
  );

  /** Firma dell'agent di questa versione: accettata solo se è valida per la chiave impostata. */
  r.put('/agents/signature', (req, res) => change(res, () => agentUpdates.setSignature(req.body?.signature)));

  /** Chiede ai nodi di un server di aggiornarsi: lo faranno al prossimo invio, se la firma è la loro. */
  r.post('/agents/update', (req, res) => {
    const server = servers.getServer(String(req.body?.serverId || ''));
    if (!server) return res.status(404).json({ error: 'Server non trovato' });
    change(res, () => {
      agentUpdates.request(server.id);
      log.security('agent_update_requested', req.ip);
      audit?.record({
        action: 'agent_update_requested',
        detail: `Richiesto aggiornamento remoto agent su ${server.site ? `${server.site} · ` : ''}${server.name}`,
        ip: req.ip,
        severity: 'info',
      });
    });
  });

  /** Avvia l'aggiornamento in un clic su tutti i server pronti con firma valida e nodi da aggiornare. */
  r.post('/agents/update-all', (req, res) => {
    const current = state();
    const targets = current.servers.filter((s) => s.canUpdate && !s.updateRequestedAt);
    try {
      for (const s of targets) agentUpdates.request(s.id);
    } catch (err) {
      if (err instanceof AgentUpdateError) return res.status(400).json({ error: err.message });
      throw err;
    }
    if (targets.length) {
      log.security('agent_update_all_requested', req.ip);
      audit?.record({
        action: 'agent_update_all_requested',
        detail: `Richiesto aggiornamento remoto agent su ${targets.length} server`,
        ip: req.ip,
        severity: 'info',
      });
    }
    res.json({ ...state(), requestedCount: targets.length });
  });

  return r;
}
