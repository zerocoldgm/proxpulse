import { Link } from 'react-router-dom';
import { Pencil, Trash2, CircuitBoard, Server, Database, ArrowUpRight, Radio } from 'lucide-react';
import { ago } from '../../format.js';
import { TypeBadge, StatusBadge, tone } from '../../components/ui.jsx';

function AgentPill({ nodes, onClick }) {
  if (!nodes.length) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-accent/50 bg-accent/10 px-2.5 py-0.5 text-[11px] font-medium text-accent-text transition hover:bg-accent/20"
      >
        <Radio className="h-3 w-3" /> Collega agent
      </button>
    );
  }
  const stale = nodes.filter((n) => n.stale).length;
  const missing = nodes.some((n) => n.missingTools.length);
  return (
    <button type="button" onClick={onClick} className="text-left">
      <StatusBadge
        status={stale || missing ? 'warning' : 'ok'}
        label={`${nodes.length - stale}/${nodes.length} ${nodes.length === 1 ? 'nodo' : 'nodi'}`}
      />
    </button>
  );
}

/** Griglia visuale dei server di una sede: stato immediato, nodi collegati e azioni in 1 clic. */
export function ServerTable({ servers, snapOf, onAgent, onEdit, onRemove }) {
  return (
    <div className="grid gap-3.5 p-5 md:grid-cols-2 xl:grid-cols-3">
      {servers.map((s) => {
        const snap = snapOf(s.id);
        const st = s.enabled === false ? 'disabled' : snap?.status || 'pending';
        return (
          <div
            key={s.id}
            className="flex min-w-0 flex-col justify-between gap-3.5 rounded-2xl border border-line bg-surface-2/50 p-4 transition hover:border-line-strong"
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex min-w-0 items-start gap-3">
                <span
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line bg-surface ${tone(st).text}`}
                >
                  {s.type === 'pbs' ? <Database className="h-4 w-4" /> : <Server className="h-4 w-4" />}
                </span>
                <div className="min-w-0">
                  <Link
                    to={`/servers/${s.id}`}
                    className="group inline-flex max-w-full items-center gap-1 font-semibold text-fg hover:text-accent-text"
                  >
                    <span className="truncate" title={s.name}>
                      {s.name}
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-50 transition group-hover:opacity-100" />
                  </Link>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <TypeBadge type={s.type} />
                    {s.profile === 'essential' && (
                      <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] font-medium text-muted">
                        Essenziale
                      </span>
                    )}
                    <span className="truncate font-mono text-[11px] text-faint">
                      {s.mode === 'agent' ? 'Agent' : `${s.host}:${s.port}`}
                    </span>
                  </div>
                </div>
              </div>
              <StatusBadge status={st} />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-y border-line/60 py-2.5 text-xs">
              <AgentPill nodes={s.agentNodes || []} onClick={() => onAgent(s)} />
              <span className="text-[11px] text-muted">
                {s.mode === 'agent'
                  ? snap?.lastReportAt
                    ? `dati ${ago(snap.lastReportAt)}`
                    : 'in attesa del primo invio'
                  : s.tokenId || 'API'}
              </span>
            </div>

            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                className="btn-ghost flex-1 justify-center py-1.5 text-xs"
                onClick={() => onAgent(s)}
                aria-label={`Comando agent di ${s.name}`}
              >
                <CircuitBoard className="h-3.5 w-3.5" /> Comando
              </button>
              <button
                type="button"
                className="btn-ghost px-2.5 py-1.5 text-xs"
                onClick={() => onEdit(s)}
                aria-label={`Modifica ${s.name}`}
                title="Modifica"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span className="sr-only">Modifica</span>
              </button>
              <button
                type="button"
                className="btn-danger px-2.5 py-1.5 text-xs"
                onClick={() => onRemove(s)}
                aria-label={`Elimina ${s.name}`}
                title="Elimina"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="sr-only">Elimina</span>
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
