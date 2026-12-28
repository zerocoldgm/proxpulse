import { useState } from 'react';
import {
  CircuitBoard,
  Download,
  ExternalLink,
  MapPin,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import AgentModal from '../../components/AgentModal.jsx';
import { CodeLine } from '../../components/CodeLine.jsx';
import { api } from '../../api.js';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { useData } from '../../data.jsx';
import { Loading, useApi } from '../../useApi.jsx';
import {
  Card,
  CardHeader,
  PageHeader,
  Panel,
  RingGauge,
  StatusBadge,
  StatusDot,
} from '../../components/ui.jsx';
import { groupBySite } from '../../sites.js';
import { ago } from '../../format.js';
import { AgentTable } from './AgentTable.jsx';
import { SigningCard } from './SigningCard.jsx';

/** @typedef {import('../../../../shared/types.js').AgentFleet} AgentFleet */
/** @typedef {import('../../../../shared/types.js').AgentServer} AgentServer */

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Stato visivo della flotta agent con anello circolare e pulsante "Aggiorna tutti" in 1 clic. */
function FleetSummary({ fleet, readyCount, busy, onUpdateAll }) {
  const nodes = fleet.servers.flatMap((s) => s.nodes);
  const count = (state) => nodes.filter((n) => n.state === state).length;
  const okCount = count('ok');
  const pctOk = nodes.length ? Math.round((okCount / nodes.length) * 100) : 100;
  const todo = [
    count('outdated') && `${count('outdated')} da aggiornare`,
    count('stale') && plural(count('stale'), 'non risponde', 'non rispondono'),
    count('missing') && `${count('missing')} senza agent`,
  ].filter(Boolean);

  return (
    <Panel className="flex flex-col justify-between gap-4 p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3.5">
          <StatusDot status={todo.length ? 'warning' : 'ok'} size="h-3 w-3" />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Flotta agent (v{fleet.latest})
            </div>
            <div className="mt-1 text-lg font-semibold leading-snug">
              {todo.length
                ? `${plural(nodes.length - okCount, 'nodo', 'nodi')} da sistemare su ${nodes.length}`
                : `Agent aggiornato su ${plural(nodes.length, 'nodo', 'nodi')}`}
            </div>
            <div className="mt-1 text-xs text-muted">
              {todo.length ? `${todo.join(' · ')} · ` : ''}ultima versione dell'agent: {fleet.latest}
            </div>
          </div>
        </div>
        {nodes.length > 0 && <RingGauge value={pctOk} size={48} stroke={3.5} invert warn={99} crit={70} />}
      </div>

      {readyCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/35 bg-accent/10 px-4 py-3">
          <span className="text-xs text-fg">
            <span className="font-semibold">{plural(readyCount, 'server pronto', 'server pronti')}</span> per
            l'aggiornamento remoto verificato (firma Ed25519 + rollback automatico)
          </span>
          <button type="button" className="btn-primary py-1.5 text-xs" onClick={onUpdateAll} disabled={busy}>
            <Download className="h-3.5 w-3.5" /> Aggiorna tutti ({readyCount})
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-xs text-muted">
          <ShieldCheck className="h-4 w-4 shrink-0 text-ok" />
          <span>
            Ogni aggiornamento degli agent verifica firma Ed25519, sintassi e avvio, mantenendo la copia
            precedente pronta per rollback.
          </span>
        </div>
      )}
    </Panel>
  );
}

/** Stato versione di ProxPulse sulla VPS con controllo nuove release su GitHub e comando sicuro. */
function ServerVersionCard({ info, checking, onCheck }) {
  const versionLabel = info
    ? `v${info.currentVersion}${info.currentCommit ? ` · ${info.currentCommit}` : ''}`
    : '—';
  const latestLabel = info?.latestTag || info?.latestCommit || null;

  return (
    <Panel className="flex flex-col justify-between gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#3b82f6] to-[#1d4ed8] text-white shadow-[0_8px_18px_-6px_rgb(37_99_235/0.55)]">
            <Rocket className="h-5 w-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold">Aggiornamento ProxPulse (VPS)</h2>
              {info && (
                <StatusBadge
                  status={info.updateAvailable ? 'info' : 'ok'}
                  label={info.updateAvailable ? `Disponibile ${latestLabel}` : 'Aggiornato'}
                />
              )}
            </div>
            <p className="mt-1 font-mono text-xs text-muted">
              Versione installata: <span className="text-fg">{versionLabel}</span>
              {info?.checkedAt && !info.demo ? ` · controllato ${ago(info.checkedAt)}` : ''}
            </p>
          </div>
        </div>
        <button
          type="button"
          className="btn-ghost px-2.5 py-1.5 text-xs"
          onClick={onCheck}
          disabled={checking}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} /> Controlla
        </button>
      </div>

      {info?.checkError && (
        <p className="text-xs text-warn">Controllo su GitHub non riuscito: {info.checkError}</p>
      )}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>Comando sicuro sulla VPS (backup + verifica avvio + rollback automatico):</span>
          {info?.latestUrl && info.updateAvailable && (
            <a
              href={info.latestUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium text-accent-text hover:underline"
            >
              Note release <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
        <CodeLine code={info?.updateCommand || 'proxpulse-update'} />
        <p className="text-[11px] text-faint">
          Torna indietro in qualsiasi momento con{' '}
          <span className="font-mono text-muted">proxpulse-update --rollback</span> (oppure{' '}
          <span className="font-mono text-muted">sudo bash /opt/proxpulse/deploy/update.sh</span>).
        </p>
      </div>
    </Panel>
  );
}

export default function Agents() {
  const { overview } = useData();
  const { data, error, reload } = useApi('/agents', { refreshOn: overview });
  const { data: versionInfo, reload: reloadVersion } = useApi('/agents/version');
  const [commandFor, setCommandFor] = useState(/** @type {AgentServer | null} */ (null));
  const [checkingVersion, setCheckingVersion] = useState(false);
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

  const checkRelease = async () => {
    setCheckingVersion(true);
    try {
      await api.post('/agents/version/check', {});
      await reloadVersion();
    } finally {
      setCheckingVersion(false);
    }
  };

  const readyServers = (fleet?.servers || []).filter((s) => s.canUpdate && !s.updateRequestedAt);

  return (
    <>
      <PageHeader
        icon={CircuitBoard}
        iconTone="violet"
        title="Agent"
        subtitle="Aggiornamenti sicuri di ProxPulse e degli agent su tutti i nodi delle sedi"
      />
      {!fleet ? (
        <Loading error={error} />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 xl:grid-cols-2">
            {fleet.servers.length > 0 && (
              <FleetSummary
                fleet={fleet}
                readyCount={readyServers.length}
                busy={busy}
                onUpdateAll={updateAll}
              />
            )}
            <ServerVersionCard info={versionInfo} checking={checkingVersion} onCheck={checkRelease} />
          </div>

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
                subtitle="Diagnostica, aggiornamento e rollback sempre disponibili via SSH"
              />
              <div className="space-y-4 p-5 text-sm text-muted">
                <div className="space-y-1.5">
                  <p>
                    <span className="font-medium text-fg">Aggiorna tutto il cluster</span> dal nodo (con
                    controllo integrità automatico):
                  </p>
                  <CodeLine code="proxpulse-agent update" />
                </div>
                <div className="space-y-1.5">
                  <p>
                    <span className="font-medium text-fg">Verifica stato, versione e timer</span> del nodo:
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
