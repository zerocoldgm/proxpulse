import { useState } from 'react';
import {
  CircuitBoard,
  Download,
  FlaskConical,
  Loader2,
  MapPin,
  ShieldCheck,
  Terminal,
  Wrench,
} from 'lucide-react';
import AgentModal from '../../components/AgentModal.jsx';
import { CodeLine } from '../../components/CodeLine.jsx';
import { api } from '../../api.js';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { useData } from '../../data.jsx';
import { Loading, useApi } from '../../useApi.jsx';
import { Card, CardHeader, MetricStrip, PageHeader } from '../../components/ui.jsx';
import { groupBySite } from '../../sites.js';
import { AgentTable } from './AgentTable.jsx';
import { SigningCard } from './SigningCard.jsx';

/** @typedef {import('../../../../shared/types.js').AgentFleet} AgentFleet */
/** @typedef {import('../../../../shared/types.js').AgentServer} AgentServer */

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Stato visivo della flotta agent con anello di salute, rollout Canary (1 di prova) e Aggiorna tutti. */
function FleetSummary({ fleet, readyServers, inProgress, busy, onCanary, onUpdateAll }) {
  const nodes = fleet.servers.flatMap((s) => s.nodes);
  const count = (state) => nodes.filter((n) => n.state === state).length;
  const okCount = count('ok');
  const pctOk = nodes.length ? Math.round((okCount / nodes.length) * 100) : 100;
  const missingToolsNodes = nodes.filter((n) => (n.missingTools || []).length > 0).length;
  const todo = [
    count('outdated') && `${count('outdated')} da aggiornare`,
    count('stale') && plural(count('stale'), 'non risponde', 'non rispondono'),
    count('missing') && `${count('missing')} senza agent`,
  ].filter(Boolean);

  return (
    <div className="space-y-3">
      <MetricStrip
        ariaLabel="Stato flotta agent"
        items={[
          {
            icon: CircuitBoard,
            label: 'Nodi allineati',
            value: `${okCount}/${nodes.length}`,
            sub: todo.length ? todo.join(' · ') : `Tutti alla v${fleet.latest}`,
            ring: nodes.length ? pctOk : undefined,
            ringInvert: true,
            status: todo.length ? 'warning' : 'ok',
          },
          {
            icon: ShieldCheck,
            label: 'Versione Agent',
            value: `v${fleet.latest}`,
            sub: 'Firma Ed25519 + rollback .prev',
            status: 'ok',
          },
          {
            icon: Download,
            label: 'Pronti da aggiornare',
            value: `${readyServers.length}`,
            sub: readyServers.length ? 'Aggiornabili in 1 clic' : 'Nessuno in coda',
            status: readyServers.length ? 'info' : 'ok',
          },
          {
            icon: Wrench,
            label: 'Tool RAID sui nodi',
            value: missingToolsNodes ? `${missingToolsNodes} da installare` : 'Completi',
            sub: missingToolsNodes ? 'Vedi comando nella tabella' : 'Tutti i controller rilevati',
            status: missingToolsNodes ? 'warning' : 'ok',
          },
        ]}
      />

      {inProgress.length > 0 && (
        <div className="card relative flex items-center gap-3 overflow-hidden px-4 py-2.5 text-xs text-info">
          <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-info" />
          <Loader2 className="ml-2 h-4 w-4 shrink-0 animate-spin" />
          <span>
            <span className="font-semibold">
              Aggiornamento in corso su {plural(inProgress.length, 'server', 'server')}
            </span>{' '}
            ({inProgress.map((s) => s.name).join(', ')}): i nodi installano la v{fleet.latest} entro 60s.
          </span>
        </div>
      )}

      {readyServers.length > 0 && (
        <div className="card relative flex flex-wrap items-center justify-between gap-3 overflow-hidden px-4 py-2.5">
          <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-accent" />
          <span className="pl-2 text-xs text-fg">
            <span className="font-semibold">
              {plural(readyServers.length, 'server pronto', 'server pronti')}
            </span>{' '}
            per l'aggiornamento remoto verificato (firma Ed25519 + test avvio + backup{' '}
            <span className="font-mono">.prev</span>)
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {readyServers.length > 1 && (
              <button
                type="button"
                className="btn-ghost py-1.5 text-xs"
                onClick={() => onCanary(readyServers[0])}
                disabled={busy}
                title={`Aggiorna solo "${readyServers[0].name}" come prova prima degli altri`}
              >
                <FlaskConical className="h-3.5 w-3.5" /> Aggiorna 1 di prova ({readyServers[0].name})
              </button>
            )}
            <button
              type="button"
              className="btn-primary py-1.5 text-xs"
              onClick={onUpdateAll}
              disabled={busy}
            >
              <Download className="h-3.5 w-3.5" /> Aggiorna tutti ({readyServers.length})
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Agents() {
  const { overview } = useData();
  const { data, error, reload } = useApi('/agents', { refreshOn: overview });
  const [commandFor, setCommandFor] = useState(/** @type {AgentServer | null} */ (null));
  const fleet = /** @type {AgentFleet | null} */ (data);
  const [busy, result, run] = useAction();

  const update = (/** @type {AgentServer} */ server) =>
    run(async () => {
      await api.post('/agents/update', { serverId: server.id });
      await reload();
      return `Aggiornamento richiesto per "${server.name}": i nodi lo installano al prossimo invio, entro un minuto.`;
    });

  const updateAll = () =>
    run(async () => {
      const res = await api.post('/agents/update-all', {});
      await reload();
      const n = res?.requestedCount || 0;
      return n
        ? `Aggiornamento avviato su ${plural(n, 'server', 'server')}: i nodi si aggiornano automaticamente entro un minuto.`
        : 'Tutti i server idonei sono già in aggiornamento o aggiornati.';
    });

  const readyServers = (fleet?.servers || []).filter((s) => s.canUpdate && !s.updateRequestedAt);
  const inProgress = (fleet?.servers || []).filter((s) => Boolean(s.updateRequestedAt));

  return (
    <>
      <PageHeader
        icon={CircuitBoard}
        iconTone="violet"
        title="Agent"
        subtitle="Versione, stato e aggiornamento remoto firmato degli agent sui nodi Proxmox VE e PBS"
      />
      {!fleet ? (
        <Loading error={error} />
      ) : (
        <div className="space-y-6">
          {fleet.servers.length > 0 && (
            <FleetSummary
              fleet={fleet}
              readyServers={readyServers}
              inProgress={inProgress}
              busy={busy}
              onCanary={update}
              onUpdateAll={updateAll}
            />
          )}

          <ActionResult result={result} />

          {groupBySite(fleet.servers).map((g) => (
            <Card key={g.name}>
              <CardHeader
                icon={MapPin}
                title={g.name}
                subtitle={plural(g.servers.length, 'server', 'server')}
              />
              <AgentTable
                servers={g.servers}
                latest={fleet.latest}
                busy={busy}
                onCommand={setCommandFor}
                onUpdate={update}
              />
            </Card>
          ))}

          <div className="grid items-start gap-6 xl:grid-cols-2">
            <SigningCard signing={fleet.signing} onChange={reload} />
            <Card>
              <CardHeader
                icon={Terminal}
                title="Comandi rapidi sui nodi"
                subtitle="Diagnostica, aggiornamento manuale e rollback immediato via SSH"
              />
              <div className="space-y-4 p-5 text-sm text-muted">
                <div className="space-y-1.5">
                  <p>
                    <span className="font-medium text-fg">Aggiorna tutto il cluster</span> dal nodo (verifica
                    integrità prima di applicare):
                  </p>
                  <CodeLine code="proxpulse-agent update" />
                </div>
                <div className="space-y-1.5">
                  <p>
                    <span className="font-medium text-fg">Diagnosi completa sul nodo</span> (permessi,
                    isolamento, tool RAID e connessione):
                  </p>
                  <CodeLine code="proxpulse-agent doctor" />
                </div>
                <div className="space-y-1.5">
                  <p>
                    <span className="font-medium text-fg">Stato rapido</span> versione, ultimo invio e timer:
                  </p>
                  <CodeLine code="proxpulse-agent status" />
                </div>
                <div className="space-y-1.5">
                  <p>
                    <span className="font-medium text-fg">Rollback istantaneo</span> alla versione precedente
                    salvata:
                  </p>
                  <CodeLine code="proxpulse-agent rollback" />
                </div>
                <p className="text-xs text-faint">
                  Dove l'agent non è ancora installato o è precedente alla versione 6, usa il pulsante{' '}
                  <span className="text-muted">Comando</span> accanto al server.
                </p>
              </div>
            </Card>
          </div>
        </div>
      )}
      {commandFor && (
        <AgentModal
          server={commandFor}
          onClose={() => {
            setCommandFor(null);
            reload();
          }}
        />
      )}
    </>
  );
}
