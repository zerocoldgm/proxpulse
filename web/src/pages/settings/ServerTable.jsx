import { Pencil, Trash2, CircuitBoard } from 'lucide-react';
import { ago } from '../../format.js';
import { ScrollX, TypeBadge, StatusBadge } from '../../components/ui.jsx';

function AgentCell({ nodes, onClick }) {
  if (!nodes.length)
    return (
      <button
        onClick={onClick}
        className="text-xs text-muted underline decoration-dotted underline-offset-4 hover:text-accent"
      >
        Collega
      </button>
    );
  const stale = nodes.filter((n) => n.stale).length;
  const missing = nodes.some((n) => n.missingTools.length);
  return (
    <button onClick={onClick} className="text-left">
      <StatusBadge
        status={stale || missing ? 'warning' : 'ok'}
        label={`${nodes.length - stale}/${nodes.length} ${nodes.length === 1 ? 'nodo' : 'nodi'}`}
      />
    </button>
  );
}

export function ServerTable({ servers, snapOf, onAgent, onEdit, onRemove }) {
  return (
    <ScrollX label="Server della sede">
      <table className="w-full min-w-[860px] table-fixed text-sm">
        <colgroup>
          <col className="w-[24%]" />
          <col className="w-[8%]" />
          <col className="w-[12%]" />
          <col className="w-[20%]" />
          <col className="w-[12%]" />
          <col className="w-[12%]" />
          <col className="w-[12%]" />
        </colgroup>
        <thead>
          <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-faint">
            <th className="px-5 py-2.5 font-medium">Server</th>
            <th className="px-3 py-2.5 font-medium">Tipo</th>
            <th className="px-3 py-2.5 font-medium">Collegamento</th>
            <th className="px-3 py-2.5 font-medium">Dettagli</th>
            <th className="px-3 py-2.5 font-medium">Stato</th>
            <th className="px-3 py-2.5 font-medium">Nodi con agent</th>
            <th className="px-5 py-2.5">
              <span className="sr-only">Azioni</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/70">
          {servers.map((s) => (
            <tr key={s.id} className="hover:bg-surface-2/50">
              <td className="truncate px-5 py-3 font-medium" title={s.name}>
                {s.name}
              </td>
              <td className="px-3 py-3">
                <TypeBadge type={s.type} />
              </td>
              <td className="px-3 py-3 text-xs">
                {s.mode === 'agent' ? (
                  <span className="text-fg">Agent</span>
                ) : (
                  <span className="font-mono text-muted">
                    {s.host}:{s.port}
                  </span>
                )}
              </td>
              <td className="px-3 py-3 text-xs text-muted">
                {s.mode === 'agent' ? (
                  snapOf(s.id)?.lastReportAt ? (
                    `dati ricevuti ${ago(snapOf(s.id).lastReportAt)}`
                  ) : (
                    'in attesa del primo invio'
                  )
                ) : (
                  <>
                    <span className="font-mono">{s.tokenId}</span> ·{' '}
                    {s.fingerprint ? 'fingerprint' : s.verifyTls ? 'TLS verificato' : 'TLS non verificato'}
                  </>
                )}
              </td>
              <td className="px-3 py-3">
                <StatusBadge status={s.enabled === false ? 'disabled' : snapOf(s.id)?.status || 'pending'} />
              </td>
              <td className="px-3 py-3">
                <AgentCell nodes={s.agentNodes || []} onClick={() => onAgent(s)} />
              </td>
              <td className="px-5 py-3">
                <div className="flex justify-end gap-1.5">
                  <button
                    className="btn-ghost px-2 py-1.5"
                    onClick={() => onAgent(s)}
                    aria-label="Comando agent"
                    title="Comando agent"
                  >
                    <CircuitBoard className="h-3.5 w-3.5" />
                  </button>
                  <button className="btn-ghost px-2 py-1.5" onClick={() => onEdit(s)} aria-label="Modifica">
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button className="btn-danger px-2 py-1.5" onClick={() => onRemove(s)} aria-label="Elimina">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollX>
  );
}
