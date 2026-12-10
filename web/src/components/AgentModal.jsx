import { useCallback, useEffect, useRef, useState } from 'react';
import { X, Copy, Check, Terminal, RotateCcw, Trash2, Loader2, CircleCheck, Info } from 'lucide-react';
import { api } from '../api.js';
import { StatusBadge } from './ui.jsx';
import { ago } from '../format.js';
import { fullName } from '../../../shared/servers.js';

const URL_KEY = 'pp_agent_url';

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      return await navigator.clipboard.writeText(text);
    } catch {
      /* permesso negato: usa il metodo alternativo */
    }
  }
  // http in LAN: l'API clipboard non è disponibile, usiamo il vecchio metodo
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
}

function CodeLine({ code }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await copyText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <div className="group relative rounded-xl border border-line bg-bg/80">
      <pre className="overflow-x-auto whitespace-pre-wrap break-words px-4 py-3 pr-24 font-mono text-[12px] leading-relaxed text-fg/90">
        {code.split(/ (?=--)/).map((part, i) =>
          i === 0 ? (
            part
          ) : (
            <span key={i}>
              {' '}
              <span className="whitespace-nowrap">{part}</span>
            </span>
          ),
        )}
      </pre>
      <button type="button" onClick={copy} className="btn-ghost absolute right-2 top-2 px-2.5 py-1.5 text-xs">
        {copied ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? 'Copiato' : 'Copia'}
      </button>
    </div>
  );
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
  const [data, setData] = useState(null);
  const [url, setUrl] = useState(() => localStorage.getItem(URL_KEY) || window.location.origin);
  const [insecure, setInsecure] = useState(false);
  const timer = useRef();

  const load = useCallback(
    () =>
      api
        .get(`/servers/${server.id}/agent`)
        .then(setData)
        .catch(() => {}),
    [server.id],
  );
  useEffect(() => {
    load();
    timer.current = setInterval(load, 4000);
    return () => clearInterval(timer.current);
  }, [load]);
  useEffect(() => localStorage.setItem(URL_KEY, url), [url]);

  const base = url.trim().replace(/\/+$/, '');
  const k = insecure ? 'k' : '';
  const command = data
    ? `curl -fsSL${k} ${base}/agent/install.sh | bash -s -- --url ${base} --token ${data.token}${insecure ? ' --insecure' : ''}`
    : '';

  const regenerate = async () => {
    if (
      !confirm(
        'Rigenerare il token? Gli agent già installati smetteranno di inviare dati finché non riesegui il nuovo comando su ogni nodo.',
      )
    )
      return;
    await api.post(`/servers/${server.id}/agent/token`);
    load();
  };
  const removeNode = async (node) => {
    if (
      !confirm(
        `Rimuovere i dati del nodo ${node}? (Disinstalla prima l'agent sul nodo, altrimenti ricomparirà al prossimo invio.)`,
      )
    )
      return;
    await api.del(`/servers/${server.id}/agent/nodes/${encodeURIComponent(node)}`);
    load();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="agent-modal-title"
        className="relative flex h-full w-full max-w-2xl flex-col border-l border-line bg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <div>
            <h2 id="agent-modal-title" className="font-semibold">
              {isAgent ? 'Collega il server' : 'Agent RAID hardware'}
            </h2>
            <p className="text-xs text-muted">{fullName(server)}</p>
          </div>
          <button type="button" onClick={onClose} className="btn-ghost px-2" aria-label="Chiudi">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {isAgent ? (
            <p className="text-sm text-muted">
              Installa l'agent su questo server Proxmox VE o Backup Server (in un cluster, su{' '}
              <span className="text-fg">ogni nodo</span>). Ogni minuto invia a ProxPulse stato dei nodi,
              dischi SMART, ZFS, storage, backup e RAID hardware, con una connessione{' '}
              <span className="text-fg">in uscita</span> HTTPS: nella sede non serve aprire porte. Se l'agent
              smette di inviare, il server risulta offline.
            </p>
          ) : (
            <p className="text-sm text-muted">
              Le API di Proxmox non mostrano lo stato dei controller RAID hardware (Dell PERC, Broadcom/LSI
              MegaRAID, HPE Smart Array, Adaptec) né del RAID software mdadm. L'agent è un piccolo script che
              li legge <span className="text-fg">in sola lettura</span> e invia lo stato a ProxPulse ogni
              minuto. Non serve aprire porte sui nodi.
            </p>
          )}

          <Step n="1" title="Indirizzo di ProxPulse raggiungibile dai nodi">
            <input
              className="input font-mono"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://proxpulse.miodominio.it"
            />
            <p className="mt-1.5 text-[11px] text-faint">
              Precompilato con l'indirizzo che stai usando ora: cambialo solo se i nodi raggiungono ProxPulse
              con un indirizzo diverso.
            </p>
            {base.startsWith('https://') && (
              <label className="mt-2 flex items-center gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  className="accent-[var(--color-accent)]"
                  checked={insecure}
                  onChange={(e) => setInsecure(e.target.checked)}
                />
                ProxPulse usa un certificato self-signed
              </label>
            )}
          </Step>

          <Step n="2" title="Incolla questo comando nella shell di ogni nodo (come root)">
            {data ? (
              <CodeLine code={command} />
            ) : (
              <div className="h-14 animate-pulse rounded-xl bg-surface-2" />
            )}
            <ul className="mt-2 space-y-1 text-[11px] text-faint">
              <li>
                • In Proxmox: seleziona il nodo → <span className="text-muted">Shell</span>, incolla e premi
                Invio.
              </li>
              <li>
                • In un cluster ripeti lo stesso comando su ogni nodo: il token vale per tutto il cluster.
              </li>
              <li>
                • Un altro Proxmox VE separato o un Backup Server della stessa sede va aggiunto come server a
                parte, con il suo comando: ProxPulse rifiuta i dati di un server con il comando sbagliato.
              </li>
              <li>• Lo stesso comando serve anche per aggiornare l'agent.</li>
            </ul>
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
                <Loader2 className="h-4 w-4 animate-spin" /> In attesa del primo invio… questa lista si
                aggiorna da sola.
              </div>
            )}
          </Step>

          <div className="rounded-xl border border-line bg-bg/40">
            <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-xs font-medium text-muted">
              <Info className="h-3.5 w-3.5" /> Strumenti del produttore richiesti dall'agent
            </div>
            <ul className="space-y-1.5 px-4 py-3 text-xs text-muted">
              <li>
                <span className="text-fg">Dell PERC / Broadcom-LSI MegaRAID</span>:{' '}
                <span className="font-mono">perccli</span> o <span className="font-mono">storcli</span>{' '}
                (pacchetto .deb dal sito Dell/Broadcom)
              </li>
              <li>
                <span className="text-fg">HPE Smart Array</span>: <span className="font-mono">ssacli</span>{' '}
                (repository HPE MCP)
              </li>
              <li>
                <span className="text-fg">Adaptec / Microchip</span>:{' '}
                <span className="font-mono">arcconf</span>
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
              <span className="font-mono text-fg/90">proxpulse-agent test</span> — invia subito un report e
              mostra cosa è stato rilevato
            </p>
            <p>
              <span className="font-mono text-fg/90">proxpulse-agent uninstall</span> — rimuove l'agent
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line px-6 py-4">
          <button type="button" className="btn-ghost" onClick={regenerate}>
            <RotateCcw className="h-4 w-4" /> Rigenera token
          </button>
          <button type="button" className="btn-primary" onClick={onClose}>
            <CircleCheck className="h-4 w-4" /> Fatto
          </button>
        </div>
      </div>
    </div>
  );
}
