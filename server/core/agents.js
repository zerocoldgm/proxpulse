// @ts-check
import { AGENT_VERSION, SELF_UPDATE_SINCE, isOutdated } from '../agent/report.js';

/** @typedef {import('../../shared/types.js').AgentNode} AgentNode */
/** @typedef {import('../../shared/types.js').AgentFleet} AgentFleet */

/** @returns {AgentNode} */
const installed = (r) => ({
  node: r.node,
  state: r.stale ? 'stale' : isOutdated(r.agentVersion) ? 'outdated' : 'ok',
  agentVersion: r.agentVersion,
  receivedAt: r.receivedAt,
  system: r.system || '',
});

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
 * Come si sistema un server con agent vecchi o mancanti: da un nodo che sa aggiornarsi da solo
 * (`proxpulse-agent update` raggiunge anche gli altri nodi del cluster), altrimenti con il comando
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
export function agentFleet({ servers, reports, poller }) {
  const list = servers.listServers().map((s) => {
    /** @type {AgentNode[]} */
    const nodes = reports.getNodeReports(s.id).map(installed);
    if (s.mode === 'agent') {
      const seen = new Set(nodes.map((n) => n.node));
      const cluster = poller.getSnapshot(s.id)?.nodes || [];
      for (const n of cluster) if (!seen.has(n.name)) nodes.push(missing(n));
    }
    return { ...s, nodes, ...howToFix(nodes) };
  });
  return { latest: AGENT_VERSION, servers: list };
}
