import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { CircuitBoard, Download, ShieldCheck, Zap } from 'lucide-react';
import { ago } from '../../format.js';
import { ScrollX, StatusBadge, TypeBadge } from '../../components/ui.jsx';

/** @typedef {import('../../../../shared/types.js').AgentServer} AgentServer */
/** @typedef {import('../../../../shared/types.js').AgentNode} AgentNode */

/** Stato dell'agent di un nodo: colore ed etichetta. */
const STATE = {
  ok: ['ok', 'Aggiornato'],
  outdated: ['info', 'Da aggiornare'],
  stale: ['warning', 'Non risponde'],
  missing: ['pending', 'Non installato'],
};

/** Aggiornamento dal pannello sul nodo: colore, etichetta e spiegazione. */
const REMOTE = {
  on: ['text-ok', 'Attivo', 'Il nodo installa le versioni firmate con la chiave impostata qui'],
  off: ['text-muted', 'Non attivo', 'Su questo nodo l’agent si aggiorna solo a mano'],
  'other-key': [
    'text-warn',
    'Altra chiave',
    'Il nodo accetta una chiave diversa da quella impostata qui: riesegui lì il comando di installazione',
  ],
};

/** Cosa fare a mano per sistemare gli agent di un server. @param {{ server: AgentServer }} props */
function Fix({ server }) {
  if (server.updateRequestedAt)
    return (
      <p role="status" className="mt-1 text-xs text-info">
        Aggiornamento richiesto: i nodi lo installano al prossimo invio, entro un minuto
      </p>
    );
  if (server.canUpdate) return null;
  if (server.updateFrom)
    return (
      <p className="mt-1 text-xs text-muted">
        Su <span className="text-fg">{server.updateFrom}</span> esegui{' '}
        <span className="font-mono text-fg/90">proxpulse-agent update</span>
      </p>
    );
  if (server.needsCommand) return <p className="mt-1 text-xs text-muted">Usa il comando completo →</p>;
  return null;
}

/** @param {{ node: AgentNode, latest: number }} props */
function NodeCells({ node, latest }) {
  const [status, label] = STATE[node.state];
  const remote = node.remote ? REMOTE[node.remote] : null;
  return (
    <>
      <td className="px-3 py-3 font-medium">{node.node}</td>
      <td className="px-3 py-3">
        <StatusBadge status={status} label={label} />
        {(node.runMs != null || node.isolated) && (
          <div className="mt-1">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                node.loadShed ? 'border-warn/35 bg-warn/10 text-warn' : 'border-ok/30 bg-ok/10 text-ok'
              }`}
              title={`Agent isolato (CPU ≤ 15%, RAM ≤ 256 MB, nice 19, I/O idle)${
                node.load1 != null ? ` · load nodo: ${node.load1}` : ''
              }${node.loadShed ? ' · salvavita carico attivo' : ''}`}
            >
              {node.loadShed ? <Zap className="h-2.5 w-2.5" /> : <ShieldCheck className="h-2.5 w-2.5" />}
              {node.loadShed ? 'Salvavita' : 'Zero-Impatto'}
              {node.runMs != null ? ` · ${node.runMs} ms` : ''}
            </span>
          </div>
        )}
        {node.updateError && (
          <p className="mt-1 text-xs text-warn">Aggiornamento rifiutato: {node.updateError}</p>
        )}
        {node.missingTools && node.missingTools.length > 0 && (
          <p className="mt-1 text-xs text-warn">Tool RAID mancante: {node.missingTools.join(', ')}</p>
        )}
      </td>
      <td className="px-3 py-3 tabular-nums">
        {node.agentVersion === null ? (
          <span className="text-faint">—</span>
        ) : (
          <>
            {node.agentVersion}
            {node.agentVersion < latest && <span className="text-muted"> → {latest}</span>}
          </>
        )}
      </td>
      <td className={`px-3 py-3 text-xs ${remote ? remote[0] : 'text-faint'}`} title={remote?.[2]}>
        {remote ? remote[1] : '—'}
      </td>
      <td className="px-3 py-3 text-xs text-muted">
        {node.receivedAt ? ago(node.receivedAt) : node.off ? 'nodo spento' : '—'}
      </td>
      <td className="truncate px-3 py-3 text-xs text-muted" title={node.system}>
        {node.system || '—'}
      </td>
    </>
  );
}

/**
 * Nodi di una sede, un server dopo l'altro: il nome del server e il pulsante del comando
 * occupano tutte le righe dei suoi nodi.
 * @param {{ servers: AgentServer[], latest: number, busy: boolean,
 *   onCommand: (s: AgentServer) => void, onUpdate: (s: AgentServer) => void }} props
 */
export function AgentTable({ servers, latest, busy, onCommand, onUpdate }) {
  return (
    <ScrollX label="Agent della sede">
      <table className="w-full min-w-[980px] table-fixed text-sm">
        <colgroup>
          <col className="w-[21%]" />
          <col className="w-[11%]" />
          <col className="w-[15%]" />
          <col className="w-[8%]" />
          <col className="w-[10%]" />
          <col className="w-[10%]" />
          <col className="w-[14%]" />
          <col className="w-[11%]" />
        </colgroup>
        <thead>
          <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-faint">
            <th className="px-5 py-2.5 font-medium">Server</th>
            <th className="px-3 py-2.5 font-medium">Nodo</th>
            <th className="px-3 py-2.5 font-medium">Agent</th>
            <th className="px-3 py-2.5 font-medium">Versione</th>
            <th className="px-3 py-2.5 font-medium">Dal pannello</th>
            <th className="px-3 py-2.5 font-medium">Ultimo invio</th>
            <th className="px-3 py-2.5 font-medium">Sistema</th>
            <th className="px-5 py-2.5">
              <span className="sr-only">Azioni</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/70">
          {servers.map((s) => {
            const rows = Math.max(s.nodes.length, 1);
            const [first, ...others] = s.nodes;
            return (
              <Fragment key={s.id}>
                <tr>
                  <th scope="rowgroup" rowSpan={rows} className="px-5 py-3 text-left align-top font-normal">
                    <div className="flex items-center gap-2">
                      <Link to={`/servers/${s.id}`} className="truncate font-medium hover:text-accent">
                        {s.name}
                      </Link>
                      <TypeBadge type={s.type} />
                    </div>
                    <Fix server={s} />
                  </th>
                  {first ? (
                    <NodeCells node={first} latest={latest} />
                  ) : (
                    <td colSpan={6} className="px-3 py-3 text-xs text-muted">
                      {s.mode === 'agent'
                        ? "In attesa del primo invio: installa l'agent con il comando"
                        : 'Collegamento diretto: agent non installato (serve solo per il RAID hardware)'}
                    </td>
                  )}
                  <td rowSpan={rows} className="px-5 py-3 align-top">
                    <div className="flex flex-col items-end gap-1.5">
                      {s.canUpdate && !s.updateRequestedAt && (
                        <button
                          className="btn-primary px-2.5 py-1.5 text-xs"
                          onClick={() => onUpdate(s)}
                          disabled={busy}
                          aria-label={`Aggiorna gli agent di ${s.name}`}
                        >
                          <Download className="h-3.5 w-3.5" /> Aggiorna
                        </button>
                      )}
                      <button
                        className="btn-ghost px-2.5 py-1.5 text-xs"
                        onClick={() => onCommand(s)}
                        aria-label={`Comando agent di ${s.name}`}
                      >
                        <CircuitBoard className="h-3.5 w-3.5" /> Comando
                      </button>
                    </div>
                  </td>
                </tr>
                {others.map((n) => (
                  <tr key={n.node}>
                    <NodeCells node={n} latest={latest} />
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </ScrollX>
  );
}
