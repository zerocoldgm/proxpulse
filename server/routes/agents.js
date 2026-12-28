import { Router } from 'express';
import { agentFleet } from '../core/agents.js';
import { AgentUpdateError } from '../core/agent-updates.js';
import { log } from '../lib/log.js';

/** Pagina Agent: stato degli agent, chiave e firma degli aggiornamenti, richiesta di aggiornamento e versione server. */
export function agentFleetRoutes({ servers, reports, poller, agentUpdates, release, auth }) {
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

  /** Versione corrente di ProxPulse e disponibilità di nuove release su GitHub. */
  r.get('/agents/version', async (_req, res) => {
    if (!release) return res.json({ currentVersion: '0.0.0', updateAvailable: false });
    res.json(await release.check({ force: false }));
  });

  r.post('/agents/version/check', async (_req, res) => {
    if (!release) return res.json({ currentVersion: '0.0.0', updateAvailable: false });
    res.json(await release.check({ force: true }));
  });

  /** Chiave pubblica di firma: finirà nei comandi di installazione, quindi serve di nuovo la password. */
  r.put('/agents/signing-key', auth.requirePassword, (req, res) =>
    change(res, () => {
      agentUpdates.setKey(req.body?.key);
      log.security('agent_signing_key_changed', req.ip);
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
    if (targets.length) log.security('agent_update_all_requested', req.ip);
    res.json({ ...state(), requestedCount: targets.length });
  });

  return r;
}
