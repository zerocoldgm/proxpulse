import { useState } from 'react';
import { CircuitBoard, MapPin, Terminal } from 'lucide-react';
import AgentModal from '../../components/AgentModal.jsx';
import { CodeLine } from '../../components/CodeLine.jsx';
import { api } from '../../api.js';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { useData } from '../../data.jsx';
import { Loading, useApi } from '../../useApi.jsx';
import { Card, CardHeader, PageHeader, Panel, StatusDot } from '../../components/ui.jsx';
import { groupBySite } from '../../sites.js';
import { AgentTable } from './AgentTable.jsx';
import { SigningCard } from './SigningCard.jsx';

/** @typedef {import('../../../../shared/types.js').AgentFleet} AgentFleet */
/** @typedef {import('../../../../shared/types.js').AgentServer} AgentServer */

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** In una riga: quanti nodi sono a posto e cosa c'è da sistemare. */
function Summary({ fleet }) {
  const nodes = fleet.servers.flatMap((s) => s.nodes);
  const count = (state) => nodes.filter((n) => n.state === state).length;
  const todo = [
    count('outdated') && `${count('outdated')} da aggiornare`,
    count('stale') && plural(count('stale'), 'non risponde', 'non rispondono'),
    count('missing') && `${count('missing')} senza agent`,
  ].filter(Boolean);
  return (
    <Panel className="mb-6 flex items-center gap-4 p-5">
      <StatusDot status={todo.length ? 'warning' : 'ok'} size="h-3 w-3" />
      <div>
        <div className="text-lg font-semibold">
          {todo.length
            ? `${plural(nodes.length - count('ok'), 'nodo', 'nodi')} da sistemare su ${nodes.length}`
            : `Agent aggiornato su ${plural(nodes.length, 'nodo', 'nodi')}`}
        </div>
        <div className="text-xs text-muted">
          {todo.length ? `${todo.join(' · ')} · ` : ''}ultima versione dell'agent: {fleet.latest}
        </div>
      </div>
    </Panel>
  );
}

export default function Agents() {
  const { overview } = useData();
  // segue la panoramica: lo stato resta aggiornato mentre si lancia il comando sui nodi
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

  return (
    <>
      <PageHeader
        icon={CircuitBoard}
        iconTone="violet"
        title="Agent"
        subtitle="Versione e stato dell'agent su ogni nodo delle sedi"
      />
      {!fleet ? (
        <Loading error={error} />
      ) : (
        <div className="space-y-6">
          {fleet.servers.length > 0 && <Summary fleet={fleet} />}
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
              <CardHeader icon={Terminal} title="Aggiornamento dal nodo" subtitle="Sempre disponibile" />
              <div className="space-y-3 p-5 text-sm text-muted">
                <p>
                  Nella shell di un nodo (come root) basta questo comando: scarica l'ultima versione da
                  ProxPulse e la installa su <span className="text-fg">tutti i nodi del cluster</span>, con
                  l'indirizzo e il token già salvati sul nodo.
                </p>
                <CodeLine code="proxpulse-agent update" />
                <p>
                  Dove l'agent è precedente alla versione 6 o non è installato serve il comando completo: lo
                  trovi con il pulsante <span className="text-fg">Comando</span> accanto al server. Lo stesso
                  comando attiva o disattiva sul nodo l'aggiornamento dal pannello.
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
