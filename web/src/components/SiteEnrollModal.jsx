import { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  CircleCheck,
  Loader2,
  MapPin,
  Radio,
  RotateCcw,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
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
    title: 'Essenziale',
    text: 'Online, nodi, dischi SMART/temp e stato RAID',
  },
  {
    value: 'full',
    title: 'Completo',
    text: 'Include anche backup VM/CT, task e previsioni',
  },
];

/**
 * Wizard guidato e visuale per collegare un'intera sede (più PVE/cluster e PBS) con un solo comando.
 * Le opzioni tecniche (URL, TTL, certificati, aggiornamento remoto) sono racchiuse in "Opzioni avanzate".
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
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [enroll, setEnroll] = useState(/** @type {any} */ (null));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, result, run] = useAction();

  // Elenco live dei server della sede: compaiono automaticamente mentre incolli il comando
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
  const isCurrentSite = Boolean(enroll && site.trim().toLowerCase() === enroll.site.toLowerCase());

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
      subtitle={enroll ? `Sede: ${enroll.site}` : 'Un solo comando per tutti i Proxmox VE e PBS della sede'}
      onClose={() => {
        reloadServers();
        onClose();
      }}
      footer={
        <>
          <div className="flex items-center gap-2">
            {enroll && (
              <>
                <button
                  type="button"
                  className="btn-ghost text-xs"
                  onClick={regenerate}
                  disabled={busy || loading}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Rigenera
                </button>
                <button
                  type="button"
                  className="btn-danger text-xs"
                  onClick={revoke}
                  disabled={busy || loading}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Disattiva comando
                </button>
              </>
            )}
          </div>
          <button type="button" className="btn-primary" onClick={onClose}>
            <CircleCheck className="h-4 w-4" /> Fatto
          </button>
        </>
      }
    >
      {/* Passo 1: Nome della sede (pulito, senza opzioni agent) */}
      <section className="rounded-2xl border border-line bg-surface-2/50 p-5">
        <div className="mb-3 flex items-center gap-2.5">
          <span className="grid h-6 w-6 place-items-center rounded-full bg-[#2563eb] text-xs font-bold text-white">
            1
          </span>
          <h3 className="text-sm font-semibold">Scegli o crea la sede</h3>
        </div>

        <Field label="Sede">
          <input
            className="input text-base font-medium"
            value={site}
            onChange={(e) => setSite(e.target.value)}
            list="pp-enroll-sites"
            placeholder="Es. Ufficio Milano, Magazzino Torino…"
            maxLength={60}
          />
          <datalist id="pp-enroll-sites">
            {sites.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </Field>

        {sites.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-faint">Sedi esistenti:</span>
            {sites.map((name) => {
              const active = site.trim().toLowerCase() === name.toLowerCase();
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    setSite(name);
                    if (enroll && name.toLowerCase() !== enroll.site.toLowerCase()) {
                      issue(name);
                    }
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? 'border-accent bg-accent/15 text-accent-text'
                      : 'border-line bg-surface text-muted hover:border-line-strong hover:text-fg'
                  }`}
                >
                  {name}
                </button>
              );
            })}
          </div>
        )}

        {!isCurrentSite && (
          <button
            type="button"
            className="btn-primary mt-4 w-full"
            disabled={!site.trim() || loading}
            onClick={() => issue(site)}
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />}
            Genera comando per {site.trim() || 'la sede'}
          </button>
        )}

        {error && (
          <p role="alert" className="mt-3 text-sm text-crit">
            {error}
          </p>
        )}
      </section>

      {/* Passo 2: Comando pronto da copiare + radar live */}
      {enroll && (
        <>
          <section className="rounded-2xl border border-accent/40 bg-gradient-to-b from-accent/10 to-surface p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="grid h-6 w-6 place-items-center rounded-full bg-[#2563eb] text-xs font-bold text-white">
                  2
                </span>
                <h3 className="text-sm font-semibold">Copia e incolla sui server della sede</h3>
              </div>
              {enroll.expiresAt && (
                <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] text-muted">
                  Valido fino al {dateTime(enroll.expiresAt)}
                </span>
              )}
            </div>

            <p className="mb-3 text-xs leading-relaxed text-muted">
              Apri la shell come <span className="font-mono text-fg">root</span> su ogni{' '}
              <span className="font-medium text-fg">Proxmox VE</span> (nei cluster basta 1 solo nodo) e su
              ogni <span className="font-medium text-fg">Backup Server</span> della sede e incolla questo
              comando:
            </p>

            {!base ? (
              <p role="alert" className="text-sm text-warn">
                Apri “Opzioni avanzate” e imposta un indirizzo valido per ProxPulse (es.
                https://proxpulse.miodominio.it).
              </p>
            ) : (
              <CodeLine code={command} />
            )}

            <div className="mt-3 flex items-center gap-2 text-[11px] text-muted">
              <ShieldCheck className="h-4 w-4 shrink-0 text-ok" />
              <span>
                Sola lettura · nessuna porta da aprire · priorità CPU/I/O minime · cache SMART 10 min
              </span>
            </div>
          </section>

          {/* Radar live dei server collegati */}
          <section className="rounded-2xl border border-line bg-surface-2/40 p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-accent-text" />
                <h3 className="text-sm font-semibold">Server nella sede “{enroll.site}”</h3>
              </div>
              <span className="rounded-full bg-surface-3 px-2.5 py-0.5 text-xs font-medium text-muted">
                {siteServers.length} {siteServers.length === 1 ? 'server' : 'server'}
              </span>
            </div>

            {siteServers.length ? (
              <ul className="space-y-2">
                {siteServers.map((s) => {
                  const nodes = s.agentNodes || [];
                  const activeNodes = nodes.filter((n) => !n.stale).length;
                  return (
                    <li
                      key={s.id}
                      className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm"
                    >
                      <Server className="h-4 w-4 shrink-0 text-accent-text" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{s.name}</span>
                          <TypeBadge type={s.type} />
                        </div>
                        <div className="text-xs text-muted">
                          {nodes.length
                            ? `${activeNodes}/${nodes.length} ${nodes.length === 1 ? 'nodo attivo' : 'nodi attivi'} · ${ago(nodes[0].receivedAt)}`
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
              <div className="flex items-center gap-3 rounded-xl border border-dashed border-line-strong bg-surface/60 px-4 py-4 text-xs text-muted">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent-text" />
                <span>
                  In ascolto… appena incolli il comando su un server di questa sede, apparirà qui in tempo
                  reale.
                </span>
              </div>
            )}
          </section>

          {/* Opzioni avanzate agent compresse per tenere il flusso della sede pulitissimo */}
          <div className="rounded-2xl border border-line bg-surface-2/30">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="flex w-full items-center justify-between px-4 py-3 text-xs font-medium text-muted transition hover:text-fg"
            >
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Opzioni avanzate agent (profilo monitoraggio, indirizzo, scadenza, cluster)
              </span>
              <ChevronDown className={`h-4 w-4 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
            </button>
            {showAdvanced && (
              <div className="space-y-4 border-t border-line px-4 py-4">
                <div>
                  <span className="mb-1.5 block text-xs font-medium text-muted">
                    Profilo iniziale degli agent collegati (modificabile poi su ogni server)
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {PROFILE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={profile === opt.value}
                        onClick={() => {
                          setProfile(opt.value);
                          if (isCurrentSite) issue(site, { nextProfile: opt.value });
                        }}
                        className={`rounded-xl border px-3 py-2 text-left transition ${
                          profile === opt.value
                            ? 'border-accent bg-accent/15'
                            : 'border-line bg-surface hover:border-line-strong'
                        }`}
                      >
                        <span className="block text-xs font-semibold text-fg">{opt.title}</span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-muted">{opt.text}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <Field label="Indirizzo di ProxPulse raggiungibile dai nodi">
                      <input
                        id="pp-enroll-url"
                        className="input font-mono text-xs"
                        type="url"
                        value={url}
                        onChange={(e) => setUrl(e.target.value)}
                        placeholder="https://proxpulse.miodominio.it"
                      />
                    </Field>
                  </div>
                  <Field label="Validità comando">
                    <select
                      className="input text-xs"
                      value={ttlHours}
                      onChange={(e) => {
                        const nextTtl = Number(e.target.value);
                        setTtlHours(nextTtl);
                        if (isCurrentSite) issue(site, { nextTtl });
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

                <div className="space-y-2 text-xs text-muted">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="accent-[var(--color-accent)]"
                      checked={allNodes}
                      onChange={(e) => setAllNodes(e.target.checked)}
                    />
                    Nei cluster PVE installa automaticamente anche sugli altri nodi
                  </label>
                  {https && (
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="accent-[var(--color-accent)]"
                        checked={selfSigned}
                        onChange={(e) => setSelfSigned(e.target.checked)}
                      />
                      ProxPulse usa un certificato self-signed (<span className="font-mono">--insecure</span>)
                    </label>
                  )}
                  {enroll.updateKey && (
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="accent-[var(--color-accent)]"
                        checked={remoteUpdate}
                        onChange={(e) => setRemoteUpdate(e.target.checked)}
                      />
                      Consenti aggiornamenti dal pannello (solo versioni firmate)
                    </label>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      <ActionResult result={result} />
    </Drawer>
  );
}
