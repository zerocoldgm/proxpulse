import { useState } from 'react';
import { PlugZap, X, CheckCircle2, XCircle, Loader2, Terminal } from 'lucide-react';
import { api } from '../../api.js';
import { Field } from '../../components/ui.jsx';

const EMPTY = {
  mode: 'agent',
  type: 'pve',
  site: '',
  name: '',
  host: '',
  port: 8006,
  tokenId: '',
  tokenSecret: '',
  verifyTls: false,
  fingerprint: '',
  enabled: true,
};

const MODES = [
  {
    key: 'agent',
    icon: Terminal,
    title: 'Agent (consigliato)',
    text: 'Per sedi remote: un comando sui nodi, nessuna porta da aprire.',
  },
  {
    key: 'api',
    icon: PlugZap,
    title: 'Connessione diretta',
    text: 'ProxPulse interroga le API del server: deve raggiungerlo in rete.',
  },
];

const HELP = {
  pve: [
    '# Sul nodo Proxmox VE (shell come root)',
    'pveum user add monitor@pve --comment "ProxPulse"',
    'pveum acl modify / --users monitor@pve --roles PVEAuditor',
    'pveum user token add monitor@pve proxpulse --privsep 0',
    '# Token ID: monitor@pve!proxpulse   Secret: il valore "value" mostrato',
  ],
  pbs: [
    '# Sul Proxmox Backup Server (shell come root)',
    'proxmox-backup-manager user create monitor@pbs --comment "ProxPulse"',
    'proxmox-backup-manager user generate-token monitor@pbs proxpulse',
    "proxmox-backup-manager acl update / Audit --auth-id 'monitor@pbs!proxpulse'",
    '# Token ID: monitor@pbs!proxpulse   Secret: il valore "value" mostrato',
  ],
};

export function ServerForm({ initial, sites, onClose, onSaved }) {
  const editing = Boolean(initial?.id);
  const [f, setF] = useState({ ...EMPTY, ...initial, tokenSecret: '' });
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState(null);
  const [error, setError] = useState('');
  const set = (k) => (e) =>
    setF({ ...f, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });

  const setType = (type) =>
    setF({
      ...f,
      type,
      port: f.port === 8006 || f.port === 8007 || !f.port ? (type === 'pbs' ? 8007 : 8006) : f.port,
    });

  const runTest = async () => {
    setTest({ loading: true });
    try {
      setTest(await api.post('/servers/test', { ...f, id: initial?.id }));
    } catch (e) {
      setTest({ ok: false, error: e.message });
    }
  };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body =
        f.mode === 'agent'
          ? { mode: 'agent', site: f.site, name: f.name, type: f.type, enabled: f.enabled }
          : { ...f, port: Number(f.port) };
      if (editing) {
        if (!body.tokenSecret) delete body.tokenSecret;
        await api.put(`/servers/${initial.id}`, body);
        onSaved(null);
      } else onSaved(await api.post('/servers', body));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <form
        onSubmit={save}
        role="dialog"
        aria-modal="true"
        aria-labelledby="server-form-title"
        className="relative flex h-full w-full max-w-lg flex-col border-l border-line bg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 id="server-form-title" className="font-semibold">
            {editing ? `Modifica ${initial.name}` : 'Aggiungi un server'}
          </h2>
          <button type="button" onClick={onClose} className="btn-ghost px-2" aria-label="Chiudi">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <div className="grid gap-2 sm:grid-cols-2">
            {MODES.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => setF({ ...f, mode: m.key })}
                className={`rounded-xl border px-4 py-3 text-left transition ${f.mode === m.key ? 'border-accent/60 bg-accent/10' : 'border-line hover:border-faint'}`}
              >
                <span className="flex items-center gap-2 text-sm font-medium">
                  <m.icon className="h-4 w-4" /> {m.title}
                </span>
                <span className="mt-1 block text-[11px] leading-snug text-muted">{m.text}</span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-bg/50 p-1">
            {[
              ['pve', 'Proxmox VE'],
              ['pbs', 'Proxmox Backup Server'],
            ].map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setType(k)}
                className={`rounded-lg px-3 py-2 text-sm transition ${f.type === k ? 'bg-surface-3 font-medium text-fg shadow' : 'text-muted hover:text-fg'}`}
              >
                {l}
              </button>
            ))}
          </div>
          <Field label="Sede" hint="Scegli una sede esistente o scrivi il nome di una nuova">
            <input
              className="input"
              value={f.site}
              onChange={set('site')}
              list="pp-sites"
              placeholder="Milano"
              maxLength={60}
              required
            />
            <datalist id="pp-sites">
              {sites.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </Field>
          <Field label="Nome del server">
            <input
              className="input"
              value={f.name}
              onChange={set('name')}
              placeholder={f.type === 'pbs' ? 'Backup' : 'Cluster produzione'}
              maxLength={80}
              required
            />
          </Field>
          {f.mode === 'agent' ? (
            <div className="rounded-xl border border-line bg-bg/40 px-4 py-3 text-xs leading-relaxed text-muted">
              Dopo il salvataggio ti mostriamo <span className="text-fg">un comando da incollare</span> nella
              shell di questo server (in un cluster, su ogni nodo). L'agent invia i dati a ProxPulse ogni
              minuto con una connessione in uscita HTTPS:{' '}
              <span className="text-fg">nessuna porta da aprire</span> nel firewall della sede.
              <span className="mt-2 block">
                Ogni Proxmox VE separato e ogni Backup Server della sede si aggiunge come{' '}
                <span className="text-fg">server a parte</span>, con il suo comando.
              </span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <Field
                    label="Host / IP"
                    hint={f.type === 'pve' ? 'Un nodo qualsiasi del cluster' : undefined}
                  >
                    <input
                      className="input font-mono"
                      value={f.host}
                      onChange={set('host')}
                      placeholder="192.168.1.10"
                      required
                    />
                  </Field>
                </div>
                <Field label="Porta">
                  <input className="input font-mono" type="number" value={f.port} onChange={set('port')} />
                </Field>
              </div>
              <Field label="Token ID" hint="Formato utente@realm!nometoken">
                <input
                  className="input font-mono"
                  value={f.tokenId}
                  onChange={set('tokenId')}
                  placeholder={f.type === 'pbs' ? 'monitor@pbs!proxpulse' : 'monitor@pve!proxpulse'}
                  required
                />
              </Field>
              <Field
                label="Secret del token"
                hint={
                  editing
                    ? 'Lascia vuoto per mantenere quello salvato'
                    : 'Salvato cifrato (AES-256-GCM) sul server'
                }
              >
                <input
                  className="input font-mono"
                  type="password"
                  value={f.tokenSecret}
                  onChange={set('tokenSecret')}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  required={!editing}
                  autoComplete="off"
                />
              </Field>
              <div className="space-y-3 rounded-xl border border-line bg-bg/40 p-4">
                <label className="flex items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[var(--color-accent)]"
                    checked={f.verifyTls}
                    onChange={set('verifyTls')}
                  />
                  Verifica certificato TLS (CA valida)
                </label>
                <Field
                  label="Fingerprint SHA-256 (opzionale)"
                  hint="Per certificati self-signed: lo trovi in Proxmox → Sistema → Certificati. Se impostato, solo quel certificato è accettato."
                >
                  <input
                    className="input font-mono text-xs"
                    value={f.fingerprint}
                    onChange={set('fingerprint')}
                    placeholder="AB:CD:EF:…"
                  />
                </Field>
                <label className="flex items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[var(--color-accent)]"
                    checked={f.enabled}
                    onChange={set('enabled')}
                  />
                  Monitoraggio attivo
                </label>
              </div>
            </>
          )}
          {test && (
            <div
              className={`rounded-xl border px-4 py-3 text-sm ${test.loading ? 'border-line' : test.ok ? 'border-ok/30 bg-ok/10' : 'border-crit/30 bg-crit/10'}`}
            >
              {test.loading ? (
                <span className="flex items-center gap-2 text-muted">
                  <Loader2 className="h-4 w-4 animate-spin" /> Test in corso…
                </span>
              ) : test.ok ? (
                <div>
                  <p className="flex items-center gap-2 font-medium text-ok">
                    <CheckCircle2 className="h-4 w-4" /> Connessione riuscita · {test.version} ·{' '}
                    {test.latencyMs} ms
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {test.nodes} nodi · {test.disks} dischi · {test.pools} pool ZFS
                  </p>
                  {test.warnings?.map((w, i) => (
                    <p key={i} className="mt-1 text-xs text-warn">
                      ⚠ {w}
                    </p>
                  ))}
                </div>
              ) : (
                <p className="flex items-start gap-2 text-crit">
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" /> {test.error}
                </p>
              )}
            </div>
          )}
          {error && (
            <p className="rounded-lg border border-crit/30 bg-crit/10 px-3 py-2 text-sm text-crit">{error}</p>
          )}

          {f.mode === 'api' && (
            <div className="rounded-xl border border-line bg-bg/60">
              <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-xs font-medium text-muted">
                <Terminal className="h-3.5 w-3.5" /> Come creare un token in sola lettura
              </div>
              <pre className="overflow-x-auto px-4 py-3 font-mono text-[11px] leading-relaxed text-fg/85">
                {HELP[f.type].map((l) => (
                  <div key={l} className={l.startsWith('#') ? 'text-faint' : ''}>
                    {l}
                  </div>
                ))}
              </pre>
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-line px-6 py-4">
          <button
            type="button"
            className={`btn-ghost ${f.mode === 'agent' ? 'invisible' : ''}`}
            onClick={runTest}
            disabled={!f.host || !f.tokenId || (!f.tokenSecret && !editing)}
          >
            <PlugZap className="h-4 w-4" /> Prova connessione
          </button>
          <button className="btn-primary" disabled={busy}>
            {editing
              ? 'Salva modifiche'
              : f.mode === 'agent'
                ? 'Crea e mostra il comando'
                : 'Aggiungi server'}
          </button>
        </div>
      </form>
    </div>
  );
}
