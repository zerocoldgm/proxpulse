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
import { Card, CardHeader, PageHeader, Panel, RingGauge, StatusDot } from '../../components/ui.jsx';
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
    <Panel className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <StatusDot status={todo.length ? 'warning' : 'ok'} size="h-3 w-3" />
          <div className="min-w-0">
            <div className="text-lg font-semibold leading-snug">
              {todo.length
                ? `${plural(nodes.length - okCount, 'nodo', 'nodi')} da sistemare su ${nodes.length}`
                : `Agent aggiornato su ${plural(nodes.length, 'nodo', 'nodi')}`}
            </div>
            <div className="mt-0.5 text-xs text-muted">
              {todo.length ? `${todo.join(' · ')} · ` : ''}ultima versione dell'agent: {fleet.latest}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {missingToolsNodes > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-warn/35 bg-warn/10 px-3 py-1 text-xs font-medium text-warn">
              <Wrench className="h-3.5 w-3.5" />
              {plural(missingToolsNodes, 'nodo', 'nodi')} con tool RAID da installare
            </span>
          )}
          {nodes.length > 0 && <RingGauge value={pctOk} size={48} stroke={3.5} invert warn={99} crit={70} />}
        </div>
      </div>

      {inProgress.length > 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-info/35 bg-info/10 px-4 py-3 text-xs text-info">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
          <span>
            <span className="font-semibold">
              Aggiornamento in corso su {plural(inProgress.length, 'server', 'server')}
            </span>{' '}
            ({inProgress.map((s) => s.name).join(', ')}): i nodi installano la v{fleet.latest} al prossimo
            invio, entro 60 secondi.
          </span>
        </div>
      )}

      {readyServers.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/35 bg-accent/10 px-4 py-3">
          <span className="text-xs text-fg">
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
      ) : (
        <div className="flex items-center gap-2 text-xs text-muted">
          <ShieldCheck className="h-4 w-4 shrink-0 text-ok" />
          <span>
            Ogni aggiornamento degli agent verifica firma Ed25519, sintassi bash e avvio, salvando
            automaticamente la copia precedente in <span className="font-mono">.prev</span> per rollback.
          </span>
        </div>
      )}
    </Panel>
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
