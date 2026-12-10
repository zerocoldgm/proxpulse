import { hasHwRaid } from './hwraid.js';

const PRODUCT = { pve: 'Proxmox VE', pbs: 'Proxmox Backup Server' };
/** Nodi diversi accettati per un server (un cluster Proxmox VE ne ha al massimo qualche decina). */
const MAX_NODES = 64;
/** Nodi del cluster visti da un report (null se il dato manca o non è coerente). */
const nodeNames = (r) => {
  const list = r.api?.['/nodes']?.data;
  const names = Array.isArray(list) ? list.map((n) => n?.node).filter(Boolean) : [];
  return names.includes(r.node) ? names : null;
};

/**
 * Ultimo report ricevuto da ogni nodo: serverId -> Map(node -> report).
 * Salvato su disco (data/agent-state.json) così dopo un riavvio i dati restano visibili.
 */
export function createReports({ store, staleMin }) {
  const doc = store.document({
    file: 'agent-state.json',
    delayMs: 2000,
    initial: () => ({}),
    decode: (raw) => new Map(Object.entries(raw).map(([id, nodes]) => [id, new Map(Object.entries(nodes))])),
    encode: (map) => Object.fromEntries([...map].map(([id, nodes]) => [id, Object.fromEntries(nodes)])),
  });
  const load = () => doc.get();
  const scheduleSave = () => doc.changed();

  const isStale = (r) => Date.now() - new Date(r.receivedAt).getTime() > staleMin * 60 * 1000;

  function storeReport(serverId, report, receivedAt = new Date()) {
    const entry = { ...report, receivedAt: receivedAt.toISOString() };
    if (!load().has(serverId)) load().set(serverId, new Map());
    load().get(serverId).set(entry.node, entry);
    scheduleSave();
    return entry;
  }

  /** Report di tutti i nodi di un server, con il flag `stale` calcolato adesso. */
  function getNodeReports(serverId) {
    const nodes = load().get(serverId);
    if (!nodes) return [];
    return [...nodes.values()]
      .map((r) => ({ ...r, stale: isStale(r) }))
      .sort((a, b) => a.node.localeCompare(b.node));
  }

  /** Dati RAID hardware/mdadm per la UI e i controlli (solo nodi che ne hanno). */
  function getHwRaid(serverId) {
    return getNodeReports(serverId)
      .filter((r) => hasHwRaid(r.hw))
      .map((r) => ({
        node: r.node,
        receivedAt: r.receivedAt,
        stale: r.stale,
        agentVersion: r.agentVersion,
        ...r.hw,
      }));
  }

  /**
   * Lo stesso comando usato su server diversi mescolerebbe i loro dati: un Backup Server sul token
   * di un Proxmox VE (o viceversa), due Backup Server, o un nodo fuori dal cluster degli altri.
   * Restituisce il motivo del rifiuto o null. Contano solo i nodi che stanno inviando dati adesso,
   * così un server sostituito o rinominato viene accettato dopo pochi minuti.
   * Rifiuta anche un nodo nuovo quando il server ne ha già MAX_NODES.
   */
  function reportConflict(serverId, report) {
    const known = load().get(serverId);
    if (known && known.size >= MAX_NODES && !known.has(report.node))
      return `Questo comando è già usato da ${MAX_NODES} nodi: elimina dal pannello ProxPulse quelli non più in uso.`;
    if (!report.product) return null;
    const others = getNodeReports(serverId).filter((r) => !r.stale && r.product && r.node !== report.node);
    if (!others.length) return null;
    const other = others.find((r) => r.product !== report.product);
    const fix =
      'Per collegarlo aggiungi un nuovo server nella sede dal pannello ProxPulse e usa il suo comando. ' +
      'Se invece hai sostituito o rinominato il server, attendi qualche minuto e riprova.';
    if (other)
      return `Questo comando appartiene al server ${PRODUCT[other.product]} "${other.node}", non a un ${PRODUCT[report.product]}. ${fix}`;
    if (report.product === 'pbs')
      return `Questo comando è già usato dal Backup Server "${others[0].node}": ogni Backup Server ha il suo. ${fix}`;
    const mine = nodeNames(report);
    const foreign = others.find((r) => {
      const theirs = nodeNames(r);
      return mine && theirs && !mine.includes(r.node) && !theirs.includes(report.node);
    });
    if (foreign)
      return `Il nodo "${report.node}" non fa parte del cluster del nodo "${foreign.node}": un server Proxmox VE separato ha il suo comando. ${fix}`;
    return null;
  }

  function removeNodeReport(serverId, node) {
    if (load().get(serverId)?.delete(node)) scheduleSave();
  }

  function forgetServerReports(serverId) {
    if (load().delete(serverId)) scheduleSave();
  }

  return {
    storeReport,
    getNodeReports,
    getHwRaid,
    reportConflict,
    removeNodeReport,
    forgetServerReports,
  };
}
