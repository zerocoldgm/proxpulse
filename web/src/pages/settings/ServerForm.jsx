import { useState } from 'react';
import {
  PlugZap,
  CheckCircle2,
  XCircle,
  Loader2,
  Terminal,
  Server,
  Database,
  ChevronDown,
  SlidersHorizontal,
  Tag,
} from 'lucide-react';
import { api, errorText } from '../../api.js';
import { Drawer } from '../../components/Drawer.jsx';
import { Field } from '../../components/ui.jsx';

const EMPTY = {
  mode: 'agent',
  type: 'pve',
  profile: 'essential',
  site: '',
  name: '',
  guiUrl: '',
  bmcUrl: '',
  notes: '',
  host: '',
  port: 8006,
  tokenId: '',
  tokenSecret: '',
  verifyTls: false,
  fingerprint: '',
  enabled: true,
};

const HELP = {
  pve: [
    '# Sul nodo Proxmox VE (shell come root)',
    'pveum user add monitor@pve --comment "ProxPulse"',
    'pveum acl modify / --users monitor@pve --roles PVEAuditor',
    'pveum user token add monitor@pve proxpulse --privsep 0',
  ],
  pbs: [
    '# Sul Proxmox Backup Server (shell come root)',
    'proxmox-backup-manager user create monitor@pbs --comment "ProxPulse"',
    'proxmox-backup-manager user generate-token monitor@pbs proxpulse',
    "proxmox-backup-manager acl update / Audit --auth-id 'monitor@pbs!proxpulse'",
  ],
};

const OVERRIDE_FIELDS = [
  ['diskTempWarn', 'Temp. disco att. (°C)', '55'],
  ['diskTempCrit', 'Temp. disco crit. (°C)', '65'],
  ['storageWarn', 'Storage att. (%)', '85'],
  ['storageCrit', 'Storage crit. (%)', '95'],
  ['certWarnDays', 'TLS att. (giorni)', '30'],
  ['certCritDays', 'TLS crit. (giorni)', '7'],
  ['guestBackupWarnHours', 'Backup att. (ore)', '48'],
  ['guestBackupCritHours', 'Backup crit. (ore)', '168'],
];

const parseTagsInput = (raw) =>
  [
    ...new Set(
      String(raw || '')
        .split(/[\s,;]+/)
        .map((s) =>
          s
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9._-]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 24),
        )
        .filter(Boolean),
    ),
  ].slice(0, 8);

export function ServerForm({ initial, sites, onClose, onSaved }) {
  const editing = Boolean(initial?.id);
  const [f, setF] = useState({ ...EMPTY, ...initial, tokenSecret: '' });
  const [tagsText, setTagsText] = useState(() => (initial?.tags || []).join(', '));
  const [overrides, setOverrides] = useState(() => {
    const src = initial?.thresholdOverrides || {};
    const out = {};
    for (const [k] of OVERRIDE_FIELDS) out[k] = src[k] != null ? String(src[k]) : '';
    return out;
  });
  const [showTagsOverrides, setShowTagsOverrides] = useState(() =>
    Boolean(
      initial?.tags?.length ||
      (initial?.thresholdOverrides && Object.keys(initial.thresholdOverrides).length),
    ),
  );
  const [showAdvanced, setShowAdvanced] = useState(() => initial?.mode === 'api');
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState(/** @type {Record<string, any> | null} */ (null));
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
      setTest({ ok: false, error: errorText(e) });
    }
  };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const tags = parseTagsInput(tagsText);
      const ov = {};
      for (const [k] of OVERRIDE_FIELDS) {
        const val = String(overrides[k] ?? '').trim();
        if (val !== '') ov[k] = Number(val);
      }
      const thresholdOverrides = Object.keys(ov).length ? ov : null;
      const body =
        f.mode === 'agent'
          ? {
              mode: 'agent',
              site: f.site,
              name: f.name,
              type: f.type,
              profile: f.profile || 'essential',
              guiUrl: f.guiUrl || '',
              bmcUrl: f.bmcUrl || '',
              notes: f.notes || '',
              tags,
              thresholdOverrides,
              enabled: f.enabled,
            }
          : {
              ...f,
              profile: f.profile || 'essential',
              guiUrl: f.guiUrl || '',
              bmcUrl: f.bmcUrl || '',
              notes: f.notes || '',
              tags,
              thresholdOverrides,
              port: Number(f.port),
            };
      if (editing) {
        if (!body.tokenSecret) delete body.tokenSecret;
        await api.put(`/servers/${initial.id}`, body);
        onSaved(null);
      } else onSaved(await api.post('/servers', body));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      title={editing ? `Modifica ${initial.name}` : 'Aggiungi un server'}
      subtitle={editing ? initial.site : 'Scegli tipo, sede e nome: al resto pensa ProxPulse'}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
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
        </>
      }
    >
      {/* 1. Scelta visuale del tipo di server */}
      <div className="grid grid-cols-2 gap-3">
        {[
          {
            k: 'pve',
            label: 'Proxmox VE',
            sub: 'Host o cluster VM',
            icon: Server,
            tone: 'from-[#f97316] to-[#ea580c]',
          },
          {
            k: 'pbs',
            label: 'Backup Server',
            sub: 'Proxmox PBS',
            icon: Database,
            tone: 'from-[#06b6d4] to-[#0284c7]',
          },
        ].map((item) => {
          const active = f.type === item.k;
          return (
            <button
              key={item.k}
              type="button"
              onClick={() => setType(item.k)}
              aria-pressed={active}
              className={`flex items-center gap-3 rounded-2xl border p-3.5 text-left transition ${
                active
                  ? 'border-accent bg-accent/15 shadow-[0_0_0_1px_rgb(59_130_246/0.25)]'
                  : 'border-line bg-surface-2/40 hover:border-line-strong'
              }`}
            >
              <span
                className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white ${item.tone}`}
              >
                <item.icon className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-fg">{item.label}</span>
                <span className="block truncate text-[11px] text-muted">{item.sub}</span>
              </span>
            </button>
          );
        })}
      </div>

      {/* 2. Sede con chip cliccabili */}
      <Field label="Sede" hint="Clicca una sede esistente oppure scrivi il nome di una nuova">
        <input
          className="input"
          value={f.site}
          onChange={set('site')}
          list="pp-sites"
          placeholder="Es. Milano"
          maxLength={60}
          required
        />
        <datalist id="pp-sites">
          {sites.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        {sites.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {sites.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => setF({ ...f, site: name })}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  f.site.trim().toLowerCase() === name.toLowerCase()
                    ? 'border-accent bg-accent/15 text-accent-text'
                    : 'border-line bg-surface-2 text-muted hover:border-line-strong hover:text-fg'
                }`}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </Field>

      {/* 3. Nome */}
      <Field label="Nome del server">
        <input
          className="input"
          value={f.name}
          onChange={set('name')}
          placeholder={f.type === 'pbs' ? 'Es. Backup sede' : 'Es. Cluster produzione'}
          maxLength={80}
          required
        />
      </Field>

      {/* 4. Profilo monitoraggio */}
      <Field label="Cosa monitorare">
        <div className="grid grid-cols-2 gap-2">
          {[
            ['essential', 'Essenziale', 'Online, nodi, dischi SMART/temp e RAID'],
            ['full', 'Completo', 'Anche backup VM/CT, task e previsioni'],
          ].map(([key, title, desc]) => (
            <button
              key={key}
              type="button"
              onClick={() => setF({ ...f, profile: key })}
              aria-pressed={(f.profile || 'essential') === key}
              className={`rounded-xl border px-3 py-2.5 text-left transition ${
                (f.profile || 'essential') === key
                  ? 'border-accent bg-accent/15'
                  : 'border-line bg-surface-2/40 hover:border-line-strong'
              }`}
            >
              <span className="block text-xs font-semibold text-fg">{title}</span>
              <span className="mt-0.5 block text-[11px] leading-snug text-muted">{desc}</span>
            </button>
          ))}
        </div>
      </Field>

      {/* 5. Accesso rapido e note sede (opzionale) */}
      <div className="space-y-3 rounded-2xl border border-line bg-surface-2/30 p-4">
        <div className="text-xs font-semibold text-fg">Accesso rapido & Note operative (opzionale)</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="URL GUI Proxmox">
            <input
              className="input"
              value={f.guiUrl || ''}
              onChange={set('guiUrl')}
              placeholder={f.type === 'pbs' ? 'https://pbs.sede.lan:8007' : 'https://pve.sede.lan:8006'}
              maxLength={220}
            />
          </Field>
          <Field label="URL iDRAC / iLO / IPMI">
            <input
              className="input"
              value={f.bmcUrl || ''}
              onChange={set('bmcUrl')}
              placeholder="https://idrac.sede.lan"
              maxLength={220}
            />
          </Field>
        </div>
        <Field label="Note operative / Referente">
          <input
            className="input"
            value={f.notes || ''}
            onChange={set('notes')}
            placeholder="Es. Rack A2 · Referente Marco int. 204"
            maxLength={600}
          />
        </Field>
      </div>

      {/* 6. Tag e soglie personalizzate per-server (opzionale, collassabile) */}
      <div className="rounded-2xl border border-line bg-surface-2/30">
        <button
          type="button"
          onClick={() => setShowTagsOverrides((v) => !v)}
          aria-expanded={showTagsOverrides}
          className="flex w-full items-center justify-between px-4 py-3 text-xs font-medium text-muted transition hover:text-fg"
        >
          <span className="inline-flex items-center gap-2">
            <Tag className="h-3.5 w-3.5" />
            Tag & Soglie personalizzate
            {parseTagsInput(tagsText).length > 0 && (
              <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent-text">
                {parseTagsInput(tagsText).length} tag
              </span>
            )}
            {Object.values(overrides).some((v) => String(v).trim() !== '') && (
              <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[10px] font-semibold text-warn">
                soglie custom
              </span>
            )}
          </span>
          <ChevronDown className={`h-4 w-4 transition-transform ${showTagsOverrides ? 'rotate-180' : ''}`} />
        </button>

        {showTagsOverrides && (
          <div className="space-y-4 border-t border-line px-4 py-4">
            <Field
              label="Tag liberi (separati da virgola)"
              hint="Utili per classificare i server (es. produzione, critico, lab, cliente-x)"
            >
              <input
                className="input text-xs"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="Es. produzione, critico, rack-a"
                maxLength={240}
              />
              {parseTagsInput(tagsText).length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {parseTagsInput(tagsText).map((t) => (
                    <span
                      key={t}
                      className="rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 font-mono text-[11px] text-accent-text"
                    >
                      #{t}
                    </span>
                  ))}
                </div>
              )}
            </Field>

            <div>
              <div className="text-xs font-semibold text-fg">Soglie personalizzate per questo server</div>
              <p className="mt-0.5 text-[11px] text-muted">
                Lascia vuoto qualsiasi campo per usare automaticamente le soglie globali di Sistema.
              </p>
              <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                {OVERRIDE_FIELDS.map(([key, label, ph]) => (
                  <label key={key} className="block">
                    <span className="mb-1 block text-[11px] text-muted">{label}</span>
                    <input
                      type="number"
                      className="input py-1.5 font-mono text-xs"
                      value={overrides[key]}
                      onChange={(e) => setOverrides((o) => ({ ...o, [key]: e.target.value }))}
                      placeholder={`Globale (${ph})`}
                    />
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Opzioni avanzate (Connessione diretta API / abilitazione) */}
      <div className="rounded-2xl border border-line bg-surface-2/30">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          aria-expanded={showAdvanced}
          className="flex w-full items-center justify-between px-4 py-3 text-xs font-medium text-muted transition hover:text-fg"
        >
          <span className="inline-flex items-center gap-2">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Modalità di collegamento ({f.mode === 'agent' ? 'Agent consigliato' : 'API diretta'})
          </span>
          <ChevronDown className={`h-4 w-4 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
        </button>

        {showAdvanced && (
          <div className="space-y-4 border-t border-line px-4 py-4">
            <div className="grid gap-2 sm:grid-cols-2">
              {[
                {
                  key: 'agent',
                  icon: Terminal,
                  title: 'Agent (consigliato)',
                  text: 'Per sedi remote: nessuna porta da aprire.',
                },
                {
                  key: 'api',
                  icon: PlugZap,
                  title: 'Connessione diretta',
                  text: 'Interroga le API del server in LAN.',
                },
              ].map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setF({ ...f, mode: m.key })}
                  aria-pressed={f.mode === m.key}
                  className={`rounded-xl border px-3 py-2.5 text-left transition ${
                    f.mode === m.key
                      ? 'border-accent bg-accent/15'
                      : 'border-line bg-surface hover:border-line-strong'
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-fg">
                    <m.icon className="h-3.5 w-3.5" /> {m.title}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted">{m.text}</span>
                </button>
              ))}
            </div>

            {editing && (
              <label className="flex items-center gap-2.5 text-xs text-muted">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--color-accent)]"
                  checked={f.enabled}
                  onChange={set('enabled')}
                />
                Monitoraggio attivo
              </label>
            )}

            {f.mode === 'api' && (
              <>
                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2">
                    <Field label="Host / IP">
                      <input
                        className="input font-mono text-xs"
                        value={f.host}
                        onChange={set('host')}
                        placeholder="192.168.1.10"
                        required
                      />
                    </Field>
                  </div>
                  <Field label="Porta">
                    <input
                      className="input font-mono text-xs"
                      type="number"
                      value={f.port}
                      onChange={set('port')}
                    />
                  </Field>
                </div>
                <Field label="Token ID" hint="Formato utente@realm!nometoken">
                  <input
                    className="input font-mono text-xs"
                    value={f.tokenId}
                    onChange={set('tokenId')}
                    placeholder={f.type === 'pbs' ? 'monitor@pbs!proxpulse' : 'monitor@pve!proxpulse'}
                    required
                  />
                </Field>
                <Field
                  label="Secret del token"
                  hint={
                    editing ? 'Lascia vuoto per mantenere quello salvato' : 'Salvato cifrato (AES-256-GCM)'
                  }
                >
                  <input
                    className="input font-mono text-xs"
                    type="password"
                    value={f.tokenSecret}
                    onChange={set('tokenSecret')}
                    placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                    required={!editing}
                    autoComplete="off"
                  />
                </Field>
                <div className="space-y-3 rounded-xl border border-line bg-surface/60 p-3.5">
                  <label className="flex items-center gap-2.5 text-xs">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[var(--color-accent)]"
                      checked={f.verifyTls}
                      onChange={set('verifyTls')}
                    />
                    Verifica certificato TLS (CA valida)
                  </label>
                  <Field label="Fingerprint SHA-256 (opzionale)">
                    <input
                      className="input font-mono text-xs"
                      value={f.fingerprint}
                      onChange={set('fingerprint')}
                      placeholder="AB:CD:EF:…"
                    />
                  </Field>
                </div>
                <div className="rounded-xl border border-line bg-bg/60">
                  <div className="flex items-center gap-2 border-b border-line px-3.5 py-2 text-[11px] font-medium text-muted">
                    <Terminal className="h-3.5 w-3.5" /> Come creare un token in sola lettura
                  </div>
                  <pre className="overflow-x-auto px-3.5 py-2.5 font-mono text-[11px] leading-relaxed text-fg/85">
                    {HELP[f.type].map((l) => (
                      <span key={l} className={`block ${l.startsWith('#') ? 'text-faint' : ''}`}>
                        {l}
                      </span>
                    ))}
                  </pre>
                </div>
              </>
            )}
          </div>
        )}
      </div>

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
                <CheckCircle2 className="h-4 w-4" /> Connessione riuscita · {test.version} · {test.latencyMs}{' '}
                ms
              </p>
              <p className="mt-1 text-xs text-muted">
                {test.nodes} nodi · {test.disks} dischi · {test.pools} pool ZFS
              </p>
            </div>
          ) : (
            <p className="flex items-start gap-2 text-crit">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" /> {test.error}
            </p>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg border border-crit/30 bg-crit/10 px-3 py-2 text-sm text-crit">
          {error}
        </p>
      )}
    </Drawer>
  );
}
