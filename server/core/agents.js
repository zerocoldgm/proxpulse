// @ts-check
import { AGENT_VERSION, SELF_UPDATE_SINCE, isOutdated } from '../agent/report.js';

/** @typedef {import('../../shared/types.js').AgentNode} AgentNode */
/** @typedef {import('../../shared/types.js').AgentFleet} AgentFleet */

/** Cosa ha detto il nodo dell'ultimo aggiornamento proposto dal pannello e rifiutato. */
const UPDATE_ERROR = {
  download: 'il nodo non è riuscito a scaricare la nuova versione',
  signature: 'firma non valida per la chiave del nodo (o OpenSSH del nodo precedente alla 8.1)',
  version: 'la versione proposta non è successiva a quella installata',
  autorollback: 'la nuova versione ha fallito 3 invii: ripristinata automaticamente la precedente',
};

/** @returns {AgentNode} */
const installed = (r, signingKey) => {
  const state = r.stale ? 'stale' : isOutdated(r.agentVersion) ? 'outdated' : 'ok';
  return {
    node: r.node,
    state,
    agentVersion: r.agentVersion,
    receivedAt: r.receivedAt,
    system: r.system || '',
    remote: !r.updateKey ? 'off' : r.updateKey === signingKey ? 'on' : 'other-key',
    updateError:
      ((state === 'outdated' || r.updateError === 'autorollback') && UPDATE_ERROR[r.updateError]) || '',
    missingTools: Array.isArray(r.missingTools) ? r.missingTools : [],
    runMs: r.agentPerf?.runMs ?? null,
    load1: r.agentPerf?.load1 ?? null,
    loadShed: Boolean(r.agentPerf?.loadShed),
    isolated: Boolean(r.agentPerf?.isolated),
  };
};

/** @returns {AgentNode} */
const missing = (n) => ({
  node: n.name,
  state: 'missing',
  agentVersion: null,
  receivedAt: null,
  system: '',
  off: !n.online,
});

/**
 * Come si sistema a mano un server con agent vecchi o mancanti: da un nodo che sa aggiornarsi da
 * solo (`proxpulse-agent update` raggiunge anche gli altri nodi del cluster), altrimenti con il comando
 * completo di installazione. Su un nodo spento o che non risponde non c'è nulla da lanciare adesso.
 * @param {AgentNode[]} nodes
 */
function howToFix(nodes) {
  if (!nodes.some((n) => n.state === 'outdated' || (n.state === 'missing' && !n.off)))
    return { updateFrom: null, needsCommand: false };
  const able = nodes.find((n) => n.state !== 'stale' && (n.agentVersion ?? 0) >= SELF_UPDATE_SINCE);
  return { updateFrom: able?.node ?? null, needsCommand: !able };
}

/**
 * Stato dell'agent su ogni nodo di ogni server, per la pagina Agent.
 * Oltre ai nodi che inviano dati elenca quelli del cluster su cui l'agent non c'è, ma solo dove
 * l'agent è il collegamento: con la connessione diretta è facoltativo (serve al RAID hardware).
 * @returns {AgentFleet}
 */
export function agentFleet({ servers, reports, poller, agentUpdates }) {
  const signing = agentUpdates.describe();
  const list = servers.listServers().map((s) => {
    const received = reports.getNodeReports(s.id);
    /** @type {AgentNode[]} */
    const nodes = received.map((r) => installed(r, signing.key));
    if (s.mode === 'agent') {
      const seen = new Set(nodes.map((n) => n.node));
      const cluster = poller.getSnapshot(s.id)?.nodes || [];
      for (const n of cluster) if (!seen.has(n.name)) nodes.push(missing(n));
    }
    // dal pannello si aggiornano i nodi che stanno inviando dati e accettano la chiave impostata qui
    const canUpdate = received.some((r) => !r.stale && agentUpdates.accepts(r));
    return {
      ...s,
      nodes,
      ...howToFix(nodes),
      canUpdate,
      updateRequestedAt: canUpdate ? agentUpdates.requestedAt(s.id) : null,
    };
  });
  return { latest: AGENT_VERSION, signing, servers: list };
}
