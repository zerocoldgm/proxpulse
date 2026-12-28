import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Cpu,
  PackageCheck,
  RotateCw,
  ShieldAlert,
} from 'lucide-react';
import { useData } from '../../data.jsx';
import { Card, CardHeader, StatusBadge, StatusDot, TypeBadge } from '../../components/ui.jsx';
import { CodeLine } from '../../components/CodeLine.jsx';
import { fullName } from '../../../../shared/servers.js';

/**
 * Scheda "Aggiornamenti, Kernel & Versioni sui nodi Proxmox (PVE / PBS)" integrata nella pagina /updates.
 * Mostra pacchetti APT pendenti, aggiornamenti di sicurezza, badge "Riavvio richiesto" e versioni EOL.
 */
export function ProxmoxNodesCard() {
  const { overview } = useData();
  const [expandedKey, setExpandedKey] = useState(/** @type {string | null} */ (null));

  const servers = (overview?.servers || []).filter((s) => s.reachable);
  const rows = servers.flatMap((s) => {
    const sysByNode = new Map((s.nodeSystems || []).map((x) => [x.node, x]));
    const aptByNode = new Map((s.aptUpdates || []).map((x) => [x.node, x]));
    const onlineNodes = (s.nodes || []).filter((n) => n.online);
    return onlineNodes.map((n) => {
      const sys = sysByNode.get(n.name) || null;
      const apt = aptByNode.get(n.name) || null;
      return {
        key: `${s.id}|${n.name}`,
        server: s,
        node: n.name,
        sys,
        apt,
        eol: s.eol?.eol ? s.eol : null,
      };
    });
  });

  if (!rows.length) return null;

  const rebootCount = rows.filter((r) => r.sys?.rebootRequired).length;
  const secCount = rows.reduce((n, r) => n + (r.apt?.security || 0), 0);
  const totalPkgs = rows.reduce((n, r) => n + (r.apt?.total || 0), 0);

  return (
    <Card>
      <CardHeader
        icon={PackageCheck}
        title="Aggiornamenti & Kernel sui nodi Proxmox (PVE / PBS)"
        subtitle={
          totalPkgs || rebootCount
            ? `${totalPkgs} pacchetti pendenti (${secCount} sicurezza) · ${rebootCount} ${rebootCount === 1 ? 'nodo richiede riavvio kernel' : 'nodi richiedono riavvio kernel'}`
            : 'Tutti i nodi Proxmox monitorati risultano allineati (controllo in sola lettura ogni 6h)'
        }
      />
      <div className="divide-y divide-line/70">
        {rows.map(({ key, server, node, sys, apt, eol }) => {
          const isOpen = expandedKey === key;
          const hasSec = (apt?.security || 0) > 0;
          const hasUpd = (apt?.total || 0) > 0;
          const needsReboot = Boolean(sys?.rebootRequired);
          const status = eol || hasSec ? 'warning' : needsReboot || hasUpd ? 'info' : 'ok';

          return (
            <div key={key} className="px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusDot status={status === 'info' ? 'ok' : status} size="h-2 w-2" pulse={false} />
                    <Link
                      to={`/servers/${server.id}`}
                      className="font-semibold text-fg hover:text-accent-text"
                    >
                      {fullName(server)} · {node}
                    </Link>
                    <TypeBadge type={server.type} />
                    <span className="font-mono text-xs text-muted">{server.version}</span>
                    {eol && <StatusBadge status="critical" label="EOL · Fuori supporto" />}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                    {sys?.kernel && (
                      <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                        <Cpu className="h-3 w-3 text-faint" />
                        Kernel: {sys.kernel}
                        {needsReboot && sys.kernelLatest && (
                          <span className="text-warn"> → {sys.kernelLatest}</span>
                        )}
                      </span>
                    )}
                    {apt ? (
                      <span>
                        {apt.total === 0
                          ? 'Nessun pacchetto pendente'
                          : `${apt.total} pacchetti da aggiornare${apt.security ? ` (${apt.security} sicurezza)` : ''}`}
                      </span>
                    ) : (
                      <span className="text-faint">Lista APT in attesa di lettura (Agent v15+)</span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {needsReboot && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-warn/45 bg-warn/15 px-2.5 py-0.5 text-[11px] font-semibold text-warn">
                      <RotateCw className="h-3 w-3" /> Riavvio richiesto
                    </span>
                  )}
                  {hasSec && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-crit/40 bg-crit/10 px-2.5 py-0.5 text-[11px] font-semibold text-crit">
                      <ShieldAlert className="h-3 w-3" /> {apt.security} sicurezza
                    </span>
                  )}
                  {(hasUpd || needsReboot || eol) && (
                    <button
                      type="button"
                      onClick={() => setExpandedKey(isOpen ? null : key)}
                      aria-expanded={isOpen}
                      className="btn-ghost px-2.5 py-1 text-xs"
                    >
                      {isOpen ? 'Chiudi' : 'Come aggiornare'}
                      {isOpen ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                </div>
              </div>

              {isOpen && (
                <div className="mt-3 space-y-3 rounded-xl border border-line bg-surface-2/50 p-4 text-xs">
                  {eol && (
                    <div className="flex items-start gap-2 rounded-lg border border-crit/35 bg-crit/[0.06] px-3 py-2 text-fg">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-crit" />
                      <span>{eol.note}</span>
                    </div>
                  )}
                  {apt?.highlights?.length > 0 && (
                    <div>
                      <div className="mb-1.5 font-semibold text-fg">Pacchetti principali in attesa:</div>
                      <div className="flex flex-wrap gap-1.5">
                        {apt.highlights.map((p) => (
                          <span
                            key={p.name}
                            className={`rounded-md border px-2 py-0.5 font-mono text-[11px] ${
                              p.security
                                ? 'border-crit/40 bg-crit/10 text-crit'
                                : 'border-line bg-surface text-muted'
                            }`}
                          >
                            {p.name} {p.newVersion ? `→ ${p.newVersion}` : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <div className="font-semibold text-fg">
                      Comando sicuro da eseguire nella Shell di {node} (un nodo alla volta):
                    </div>
                    <CodeLine code="apt update && apt dist-upgrade" />
                  </div>
                  <p className="text-[11px] text-muted">
                    Consiglio: in un cluster Proxmox migra prima le VM su un altro nodo, aggiorna questo nodo
                    e riavvia solo se richiesto dal nuovo kernel.
                  </p>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
