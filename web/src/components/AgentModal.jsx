import { useEffect, useState } from 'react';
import { Terminal, RotateCcw, Trash2, Loader2, CircleCheck, Info } from 'lucide-react';
import { api } from '../api.js';
import { CodeLine } from './CodeLine.jsx';
import { Drawer } from './Drawer.jsx';
import { ActionResult, useAction } from './feedback.jsx';
import { StatusBadge } from './ui.jsx';
import { Loading, useApi } from '../useApi.jsx';
import { ago } from '../format.js';
import { fullName } from '../../../shared/servers.js';

const URL_KEY = 'pp_agent_url';

/**
 * Indirizzo di ProxPulse da mettere nel comando: http(s) e solo caratteri che la shell non interpreta,
 * perché il comando viene incollato così com'è in una shell di root. `null` se non è valido.
 */
export function agentBase(input) {
  const text = input.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[A-Za-z0-9._~:/[\]%-]+$/.test(text)) return null;
  try {
    new URL(text);
    return text;
  } catch {
    return null;
  }
}

function Step({ n, title, children }) {
  return (
    <div className="flex gap-4">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-accent/40 bg-accent/10 text-xs font-semibold text-accent">
        {n}
      </span>
      <div className="min-w-0 flex-1 pb-1">
        <h3 className="mb-2 text-sm font-semibold">{title}</h3>
        {children}
      </div>
    </div>
  );
}

export default function AgentModal({ server, onClose }) {
  const isAgent = server.mode === 'agent';
  // la lista dei nodi si aggiorna da sola mentre si incolla il comando
  const { data, error, reload } = useApi(`/servers/${server.id}/agent`, { refreshMs: 4000 });
  const [url, setUrl] = useState(() => localStorage.getItem(URL_KEY) || window.location.origin);
  const [selfSigned, setSelfSigned] = useState(false);
  // un Backup Server non fa parte di un cluster: l'opzione riguarda solo Proxmox VE
  const clusterable = server.type === 'pve';
  const [allNodes, setAllNodes] = useState(true);
  // possibile solo dopo aver impostato una chiave di firma nella pagina Agent
  const [remoteUpdate, setRemoteUpdate] = useState(true);
  const [busy, result, run] = useAction();
  useEffect(() => localStorage.setItem(URL_KEY, url), [url]);

  const base = agentBase(url);
  const https = Boolean(base?.startsWith('https://'));
  const insecure = https && selfSigned;
  const updateKey = remoteUpdate ? data?.updateKey : null;
  const command =
    data && base
      ? `curl -fsSL${insecure ? 'k' : ''} ${base}/agent/install.sh | bash -s -- --url ${base} --token ${data.token}${insecure ? ' --insecure' : ''}${updateKey ? ` --update-key ${updateKey}` : ''}${clusterable && allNodes ? ' --all-nodes' : ''}`
      : '';

  const regenerate = () => {
    if (
      !confirm(
        'Rigenerare il token? Gli agent già installati smetteranno di inviare dati finché non riesegui il nuovo comando su ogni nodo.',
      )
    )
      return;
    run(async () => {
      await api.post(`/servers/${server.id}/agent/token`);
      await reload();
      return 'Token rigenerato: riesegui il nuovo comando su ogni nodo.';
    });
  };
  const removeNode = (node) => {
    if (
      !confirm(
        `Rimuovere i dati del nodo ${node}? (Disinstalla prima l'agent sul nodo, altrimenti ricomparirà al prossimo invio.)`,
      )
    )
      return;
    run(async () => {
      await api.del(`/servers/${server.id}/agent/nodes/${encodeURIComponent(node)}`);
      await reload();
      return `Dati del nodo ${node} rimossi.`;
    });
  };

  return (
    <Drawer
      wide
      title={isAgent ? 'Collega il server' : 'Agent RAID hardware'}
      subtitle={fullName(server)}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={regenerate} disabled={busy || !data}>
            <RotateCcw className="h-4 w-4" /> Rigenera token
          </button>
          <button type="button" className="btn-primary" onClick={onClose}>
            <CircleCheck className="h-4 w-4" /> Fatto
          </button>
        </>
      }
    >
      {isAgent ? (
        <p className="text-sm text-muted">
          Installa l'agent su questo server Proxmox VE o Backup Server (in un cluster, su{' '}
          <span className="text-fg">tutti i nodi</span>). Ogni minuto invia a ProxPulse stato dei nodi, dischi
          SMART, ZFS, storage, backup e RAID hardware, con una connessione{' '}
          <span className="text-fg">in uscita</span> HTTPS: nella sede non serve aprire porte. Se l'agent
          smette di inviare, il server risulta offline.
        </p>
      ) : (
        <p className="text-sm text-muted">
          Le API di Proxmox non mostrano lo stato dei controller RAID hardware (Dell PERC, Broadcom/LSI
          MegaRAID, HPE Smart Array, Adaptec) né del RAID software mdadm. L'agent è un piccolo script che li
          legge <span className="text-fg">in sola lettura</span> e invia lo stato a ProxPulse ogni minuto. Non
          serve aprire porte sui nodi.
        </p>
      )}

      <Step n="1" title="Indirizzo di ProxPulse raggiungibile dai nodi">
        <input
          className="input font-mono"
          type="url"
          aria-label="Indirizzo di ProxPulse raggiungibile dai nodi"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://proxpulse.miodominio.it"
        />
        <p className="mt-1.5 text-[11px] text-faint">
          Precompilato con l'indirizzo che stai usando ora: cambialo solo se i nodi raggiungono ProxPulse con
          un indirizzo diverso.
        </p>
        {https && (
          <label className="mt-2 flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              className="accent-[var(--color-accent)]"
              checked={selfSigned}
              onChange={(e) => setSelfSigned(e.target.checked)}
            />
            ProxPulse usa un certificato self-signed
          </label>
        )}
      </Step>

      <Step
        n="2"
        title={
          clusterable && allNodes
            ? 'Incolla questo comando nella shell di un nodo (come root)'
            : 'Incolla questo comando nella shell di ogni nodo (come root)'
        }
      >
        {!base ? (
          <p role="alert" className="text-sm text-warn">
            Scrivi qui sopra un indirizzo completo e senza spazi, ad esempio https://proxpulse.miodominio.it
          </p>
        ) : data ? (
          <CodeLine code={command} />
        ) : error ? (
          <Loading error={error} />
        ) : (
          <div className="h-14 animate-pulse rounded-xl bg-surface-2" />
        )}
        <ul className="mt-2 space-y-1 text-[11px] text-faint">
          <li>
            • In Proxmox: seleziona il nodo → <span className="text-muted">Shell</span>, incolla e premi
            Invio.
          </li>
          {clusterable && allNodes ? (
            <li>
              • In un cluster basta un nodo: l'agent viene copiato sugli altri con il collegamento che i nodi
              Proxmox hanno già tra loro. I nodi spenti vanno ripresi dopo, rieseguendo il comando.
            </li>
          ) : (
            <li>
              • In un cluster ripeti lo stesso comando su ogni nodo: il token vale per tutto il cluster.
            </li>
          )}
          <li>
            • Un altro Proxmox VE separato o un Backup Server della stessa sede va aggiunto come server a
            parte, con il suo comando: ProxPulse rifiuta i dati di un server con il comando sbagliato.
          </li>
          <li>
            • Per aggiornare l'agent in seguito, su un nodo:{' '}
            <span className="font-mono text-muted">proxpulse-agent update</span> (oppure di nuovo questo
            comando).
          </li>
        </ul>
        {clusterable && (
          <label className="mt-3 flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              className="accent-[var(--color-accent)]"
              checked={allNodes}
              onChange={(e) => setAllNodes(e.target.checked)}
            />
            Installa su tutti i nodi del cluster
          </label>
        )}
        {data?.updateKey ? (
          <label className="mt-2 flex items-start gap-2 text-xs text-muted">
            <input
              type="checkbox"
              className="mt-0.5 accent-[var(--color-accent)]"
              checked={remoteUpdate}
              onChange={(e) => setRemoteUpdate(e.target.checked)}
            />
            <span>
              Consenti l'aggiornamento dal pannello
              <span className="block text-[11px] text-faint">
                L'agent installerà da solo le nuove versioni, ma solo se firmate con la tua chiave. Senza la
                spunta su questi nodi si aggiorna solo a mano.
              </span>
            </span>
          </label>
        ) : (
          data && (
            <p className="mt-2 text-[11px] text-faint">
              Per aggiornare gli agent dal pannello imposta prima una chiave di firma nella pagina Agent.
            </p>
          )
        )}
      </Step>

      <Step n="3" title="Verifica i nodi collegati">
        {!data ? null : data.nodes.length ? (
          <ul className="divide-y divide-line/70 overflow-hidden rounded-xl border border-line">
            {data.nodes.map((n) => (
              <li key={n.node} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                {n.stale ? (
                  <StatusBadge status="warning" label="Non risponde" />
                ) : (
                  <StatusBadge status="ok" label="Attivo" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{n.node}</div>
                  <div className="text-xs text-muted">
                    agent versione {n.agentVersion}
                    {n.outdated && <span className="text-info"> (da aggiornare alla {data.latest})</span>} ·
                    ultimo invio {ago(n.receivedAt)} ·{' '}
                    {n.tools.length ? (
                      <span className="font-mono">{n.tools.join(', ')}</span>
                    ) : (
                      'nessun RAID hardware'
                    )}{' '}
                    · {n.arrays} array
                    {n.problems > 0 && <span className="text-crit"> · {n.problems} problemi</span>}
                  </div>
                  {n.missingTools.map((m) => (
                    <div key={m.tool} className="mt-1 text-xs text-warn">
                      ⚠ Manca {m.tool} per il controller {m.vendor}
                    </div>
                  ))}
                </div>
                <button
                  className="btn-ghost px-2 py-1.5"
                  onClick={() => removeNode(n.node)}
                  aria-label={`Rimuovi ${n.node}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex items-center gap-3 rounded-xl border border-dashed border-line px-4 py-4 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin" /> In attesa del primo invio… questa lista si aggiorna
            da sola.
          </div>
        )}
      </Step>
      <ActionResult result={result} />

      <div className="rounded-xl border border-line bg-bg/40">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-xs font-medium text-muted">
          <Info className="h-3.5 w-3.5" /> Strumenti del produttore richiesti dall'agent
        </div>
        <ul className="space-y-1.5 px-4 py-3 text-xs text-muted">
          <li>
            <span className="text-fg">Dell PERC / Broadcom-LSI MegaRAID</span>:{' '}
            <span className="font-mono">perccli</span> o <span className="font-mono">storcli</span> (pacchetto
            .deb dal sito Dell/Broadcom)
          </li>
          <li>
            <span className="text-fg">HPE Smart Array</span>: <span className="font-mono">ssacli</span>{' '}
            (repository HPE MCP)
          </li>
          <li>
            <span className="text-fg">Adaptec / Microchip</span>: <span className="font-mono">arcconf</span>
          </li>
          <li>
            <span className="text-fg">RAID software mdadm</span>: nessuno, viene letto automaticamente
          </li>
          <li className="pt-1 text-faint">
            Se manca lo strumento, l'agent lo segnala durante l'installazione e qui in ProxPulse.
          </li>
        </ul>
      </div>

      <div className="rounded-xl border border-line bg-bg/40 px-4 py-3 text-xs text-muted">
        <div className="mb-2 flex items-center gap-2 font-medium">
          <Terminal className="h-3.5 w-3.5" /> Comandi utili sul nodo
        </div>
        <p>
          <span className="font-mono text-fg/90">proxpulse-agent test</span> — invia subito un report e mostra
          cosa è stato rilevato
        </p>
        <p>
          <span className="font-mono text-fg/90">proxpulse-agent update</span> — aggiorna l'agent all'ultima
          versione su tutti i nodi del cluster
        </p>
        <p>
          <span className="font-mono text-fg/90">proxpulse-agent uninstall</span> — rimuove l'agent
        </p>
      </div>
    </Drawer>
  );
}
