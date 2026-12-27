import { useCallback, useEffect, useState } from 'react';
import { CircleCheck, Loader2, MapPin, RotateCcw, Server, ShieldCheck, Trash2 } from 'lucide-react';
import { api, errorText } from '../api.js';
import { agentBase } from './AgentModal.jsx';
import { CodeLine } from './CodeLine.jsx';
import { Drawer } from './Drawer.jsx';
import { ActionResult, useAction } from './feedback.jsx';
import { Field, StatusBadge, TypeBadge } from './ui.jsx';
import { useApi } from '../useApi.jsx';
import { ago, dateTime } from '../format.js';

const URL_KEY = 'pp_agent_url';

const TTL_OPTIONS = [
  { value: 24, label: '24 ore' },
  { value: 168, label: '7 giorni' },
  { value: 0, label: 'Senza scadenza' },
];

const PROFILE_OPTIONS = [
  {
    value: 'essential',
    title: 'Essenziale (Online, Dischi e RAID)',
    text: 'Stato online/nodi, dischi SMART/temperature e RAID (ZFS, hardware, mdadm). Nessun avviso sui backup VM/CT.',
  },
  {
    value: 'full',
    title: 'Completo',
    text: 'Include anche backup delle VM/CT, task falliti e previsioni di riempimento storage.',
  },
];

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

/**
 * Comando unico per collegare più server (Proxmox VE singoli/cluster e Proxmox Backup Server)
 * nella stessa sede con un solo copia-incolla.
 *
 * @param {{ initialSite?: string, sites: string[], onClose: () => void, onChanged?: () => void }} props
 */
export default function SiteEnrollModal({ initialSite = '', sites, onClose, onChanged }) {
  const [site, setSite] = useState(initialSite);
  const [profile, setProfile] = useState('essential');
  const [ttlHours, setTtlHours] = useState(24);
  const [url, setUrl] = useState(() => localStorage.getItem(URL_KEY) || window.location.origin);
  const [selfSigned, setSelfSigned] = useState(false);
  const [allNodes, setAllNodes] = useState(true);
  const [remoteUpdate, setRemoteUpdate] = useState(true);
  const [enroll, setEnroll] = useState(/** @type {any} */ (null));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, result, run] = useAction();

  // Elenco aggiornato dei server della sede, così compaiono dal vivo mentre incolli il comando
  const { data: allServers, reload: reloadServers } = useApi('/servers', { refreshMs: 4000 });
  useEffect(() => localStorage.setItem(URL_KEY, url), [url]);

  const issue = useCallback(
    async (targetSite, { nextProfile = profile, nextTtl = ttlHours, regenerate = false } = {}) => {
      const clean = targetSite.trim();
      if (!clean) return;
      setLoading(true);
      setError('');
      try {
        const res = await api.post('/sites/enrollment', {
          site: clean,
          profile: nextProfile,
          ttlHours: nextTtl,
          regenerate,
        });
        setEnroll(res);
        setSite(res.site);
        setProfile(res.profile || 'full');
        onChanged?.();
      } catch (err) {
        setError(errorText(err));
      } finally {
        setLoading(false);
      }
    },
    [onChanged, profile, ttlHours],
  );

  useEffect(() => {
    const clean = initialSite.trim();
    if (!clean) return;
    let alive = true;
    api
      .post('/sites/enrollment', { site: clean, profile: 'essential', ttlHours: 24, regenerate: false })
      .then((res) => {
        if (!alive) return;
        setEnroll(res);
        setSite(res.site);
        setProfile(res.profile || 'full');
        onChanged?.();
      })
      .catch((err) => {
        if (alive) setError(errorText(err));
      });
    return () => {
      alive = false;
    };
  }, [initialSite, onChanged]);

  const base = agentBase(url);
  const https = Boolean(base?.startsWith('https://'));
  const insecure = https && selfSigned;
  const updateKey = remoteUpdate ? enroll?.updateKey : null;
  const command =
    enroll && base
      ? `curl -fsSL${insecure ? 'k' : ''} ${base}/agent/install.sh | bash -s -- --url ${base} --site-token ${enroll.token}${insecure ? ' --insecure' : ''}${updateKey ? ` --update-key ${updateKey}` : ''}${allNodes ? ' --all-nodes' : ''}`
      : '';

  const siteServers = (allServers || []).filter(
    (s) => enroll && (s.site || '').toLowerCase() === enroll.site.toLowerCase(),
  );

  const regenerate = () => {
    if (
      !enroll ||
      !confirm(
        'Generare un nuovo comando per questa sede? Il comando precedente smetterà di registrare nuovi server (quelli già collegati continuano a funzionare).',
      )
    )
      return;
    run(async () => {
      await issue(enroll.site, { regenerate: true });
      return 'Nuovo comando di sede generato.';
    });
  };

  const revoke = () => {
    if (
      !enroll ||
      !confirm(
        `Disattivare il comando di registrazione della sede "${enroll.site}"? I server già collegati continueranno a funzionare normalmente.`,
      )
    )
      return;
    run(async () => {
      await api.del(`/sites/enrollment?site=${encodeURIComponent(enroll.site)}`);
      setEnroll(null);
      onChanged?.();
      return `Comando di registrazione disattivato per "${enroll.site}".`;
    });
  };

  return (
    <Drawer
      wide
      title="Collega i server di una sede"
      subtitle={enroll ? enroll.site : 'Un solo comando per tutti i Proxmox VE e PBS della sede'}
      onClose={() => {
        reloadServers();
        onClose();
      }}
      footer={
        <>
          {enroll && (
            <>
              <button type="button" className="btn-ghost" onClick={regenerate} disabled={busy || loading}>
                <RotateCcw className="h-4 w-4" /> Rigenera
              </button>
              <button type="button" className="btn-danger" onClick={revoke} disabled={busy || loading}>
                <Trash2 className="h-4 w-4" /> Disattiva comando
              </button>
            </>
          )}
          <button type="button" className="btn-primary" onClick={onClose}>
            <CircleCheck className="h-4 w-4" /> Fatto
          </button>
        </>
      }
    >
      <p className="text-sm text-muted">
        Incolla <span className="text-fg">lo stesso comando</span> nella shell di ogni Proxmox VE (singolo o
        cluster) e Proxmox Backup Server della sede. Al primo invio ProxPulse riconosce da solo tipo, cluster
        e hostname, aggiunge il server nella sede e assegna al nodo il suo token definitivo.
      </p>

      <Step n="1" title="Scegli la sede e cosa monitorare">
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <div className="min-w-[200px] flex-1">
              <Field label="Sede" hint="Seleziona una sede esistente o scrivi il nome di una nuova">
                <input
                  className="input"
                  value={site}
                  onChange={(e) => setSite(e.target.value)}
                  list="pp-enroll-sites"
                  placeholder="Milano"
                  maxLength={60}
                />
                <datalist id="pp-enroll-sites">
                  {sites.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </Field>
            </div>
            <div className="w-40">
              <Field label="Validità comando">
                <select
                  className="input"
                  value={ttlHours}
                  onChange={(e) => {
                    const nextTtl = Number(e.target.value);
                    setTtlHours(nextTtl);
                    if (enroll && site.trim().toLowerCase() === enroll.site.toLowerCase()) {
                      issue(site, { nextTtl });
                    }
                  }}
                >
                  {TTL_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {PROFILE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={profile === opt.value}
                onClick={() => {
                  setProfile(opt.value);
                  if (enroll && site.trim().toLowerCase() === enroll.site.toLowerCase()) {
                    issue(site, { nextProfile: opt.value });
                  }
                }}
                className={`rounded-xl border px-3.5 py-2.5 text-left transition ${
                  profile === opt.value ? 'border-accent/60 bg-accent/10' : 'border-line hover:border-faint'
                }`}
              >
                <span className="block text-xs font-semibold text-fg">{opt.title}</span>
                <span className="mt-1 block text-[11px] leading-snug text-muted">{opt.text}</span>
              </button>
            ))}
          </div>

          {(!enroll || site.trim().toLowerCase() !== enroll.site.toLowerCase()) && (
            <button
              type="button"
              className="btn-primary"
              disabled={!site.trim() || loading}
              onClick={() => issue(site)}
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />}
              Genera comando per {site.trim() || 'la sede'}
            </button>
          )}
          {error && (
            <p role="alert" className="text-sm text-crit">
              {error}
            </p>
          )}
        </div>
      </Step>

      {enroll && (
        <>
          <Step n="2" title="Incolla questo comando sui server della sede (come root)">
            <div className="mb-3">
              <label className="mb-1 block text-xs text-muted" htmlFor="pp-enroll-url">
                Indirizzo di ProxPulse raggiungibile dai nodi
              </label>
              <input
                id="pp-enroll-url"
                className="input font-mono text-xs"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://proxpulse.miodominio.it"
              />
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
            </div>

            {!base ? (
              <p role="alert" className="text-sm text-warn">
                Scrivi qui sopra un indirizzo completo e senza spazi, ad esempio
                https://proxpulse.miodominio.it
              </p>
            ) : (
              <CodeLine code={command} />
            )}

            <ul className="mt-2 space-y-1 text-[11px] text-faint">
              <li>
                • Incolla lo stesso comando su ogni <span className="text-muted">Proxmox VE</span> (se è un
                cluster basta un nodo solo) e su ogni{' '}
                <span className="text-muted">Proxmox Backup Server</span> della sede.
              </li>
              <li>
                • Al primo invio ogni server riceve il proprio token definitivo: quando hai finito puoi
                disattivare questo comando senza toccare i nodi.
              </li>
              {enroll.expiresAt && (
                <li>• Valido fino al {dateTime(enroll.expiresAt)} (poi smette di accettare nuovi server).</li>
              )}
            </ul>

            <div className="mt-3 space-y-2">
              <label className="flex items-center gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  className="accent-[var(--color-accent)]"
                  checked={allNodes}
                  onChange={(e) => setAllNodes(e.target.checked)}
                />
                Nei cluster PVE installa automaticamente anche sugli altri nodi
              </label>
              {enroll.updateKey && (
                <label className="flex items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    className="accent-[var(--color-accent)]"
                    checked={remoteUpdate}
                    onChange={(e) => setRemoteUpdate(e.target.checked)}
                  />
                  Consenti l'aggiornamento dal pannello (solo versioni firmate)
                </label>
              )}
            </div>
          </Step>

          <Step n="3" title={`Server collegati nella sede "${enroll.site}"`}>
            {siteServers.length ? (
              <ul className="divide-y divide-line/70 overflow-hidden rounded-xl border border-line">
                {siteServers.map((s) => {
                  const nodes = s.agentNodes || [];
                  const activeNodes = nodes.filter((n) => !n.stale).length;
                  return (
                    <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                      <Server className="h-4 w-4 shrink-0 text-muted" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{s.name}</span>
                          <TypeBadge type={s.type} />
                          {s.profile === 'essential' && (
                            <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-muted">
                              Essenziale
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-muted">
                          {nodes.length
                            ? `${activeNodes}/${nodes.length} ${nodes.length === 1 ? 'nodo attivo' : 'nodi attivi'} · ultimo invio ${ago(nodes[0].receivedAt)}`
                            : 'in attesa del primo invio'}
                        </div>
                      </div>
                      <StatusBadge
                        status={activeNodes > 0 ? 'ok' : 'pending'}
                        label={activeNodes > 0 ? 'Collegato' : 'In attesa'}
                      />
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="flex items-center gap-3 rounded-xl border border-dashed border-line px-4 py-4 text-sm text-muted">
                <Loader2 className="h-4 w-4 animate-spin" /> In attesa del primo server della sede… questa
                lista si aggiorna da sola ogni pochi secondi.
              </div>
            )}
          </Step>
        </>
      )}

      <ActionResult result={result} />

      <div className="flex items-start gap-2.5 rounded-xl border border-line bg-bg/40 px-4 py-3 text-xs text-muted">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
        <span>
          L'agent esegue solo letture con priorità CPU e I/O minime (`IOSchedulingClass=idle`), mantiene i
          controlli pesanti (SMART e controller RAID) in cache locale ogni 10 minuti e non accumula file di
          log sul disco del server.
        </span>
      </div>
    </Drawer>
  );
}
