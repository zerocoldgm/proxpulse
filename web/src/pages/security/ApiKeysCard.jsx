import { useState } from 'react';
import { BarChart3, Check, Copy, KeyRound, Plus, Trash2 } from 'lucide-react';
import { api, errorText } from '../../api.js';
import { Card, CardHeader, Field } from '../../components/ui.jsx';
import { CodeLine } from '../../components/CodeLine.jsx';
import { ago, dateTime } from '../../format.js';

/**
 * Gestione delle chiavi API in sola lettura (`ppk_...`) per integrare ProxPulse con
 * Prometheus (`/metrics`), Grafana, Uptime Kuma o script aziendali senza mai esporre credenziali admin.
 */
export function ApiKeysCard({ keys = [], onChange }) {
  const [label, setLabel] = useState('');
  const [ttlDays, setTtlDays] = useState('');
  const [password, setPassword] = useState('');
  const [createdKey, setCreatedKey] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const createKey = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setCreatedKey('');
    try {
      const res = await api.post('/access/api-keys', {
        label: label.trim(),
        ttlDays: ttlDays === '' ? null : Number(ttlDays),
        password,
      });
      setCreatedKey(res.key || '');
      setLabel('');
      setPassword('');
      onChange?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const revokeKey = async (id) => {
    setError('');
    try {
      await api.del(`/access/api-keys/${id}`);
      onChange?.();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const copyRaw = async () => {
    if (!createdKey) return;
    try {
      await navigator.clipboard.writeText(createdKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* fallback: utente seleziona il testo */
    }
  };

  const base = typeof window !== 'undefined' ? window.location.origin : 'https://proxpulse.esempio.it';

  return (
    <Card>
      <CardHeader
        icon={BarChart3}
        title="API Integrazioni & Prometheus"
        subtitle="Chiavi revocabili in sola lettura per /api/v1/status (JSON) e /metrics (Prometheus / Grafana)"
      />
      <div className="space-y-4 p-5">
        <div className="rounded-xl border border-line bg-surface-2/40 p-3.5 text-xs text-muted">
          <div className="font-medium text-fg">Endpoint in sola lettura pronti all’uso</div>
          <div className="mt-2 space-y-2">
            <CodeLine code={`curl -H "Authorization: Bearer <CHIAVE>" ${base}/api/v1/status`} />
            <CodeLine code={`curl -H "Authorization: Bearer <CHIAVE>" ${base}/metrics`} />
          </div>
          <p className="mt-2 text-[11px] text-faint">
            Funzionano anche con la whitelist IP attiva (autenticazione tramite Bearer token con blocco
            automatico anti brute-force). Nessuna modifica possibile: sola lettura.
          </p>
        </div>

        <form onSubmit={createKey} className="space-y-3 rounded-xl border border-line bg-surface-2/25 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nome integrazione">
              <input
                className="input text-xs"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Es. Grafana ufficio, Uptime Kuma"
                maxLength={60}
                required
              />
            </Field>
            <Field label="Scadenza (opzionale)">
              <select className="input text-xs" value={ttlDays} onChange={(e) => setTtlDays(e.target.value)}>
                <option value="">Senza scadenza</option>
                <option value="30">30 giorni</option>
                <option value="90">90 giorni</option>
                <option value="365">1 anno</option>
              </select>
            </Field>
          </div>
          <Field label="Conferma password amministratore">
            <input
              type="password"
              className="input text-xs"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password del pannello (non richiesta in demo)"
              autoComplete="current-password"
            />
          </Field>
          <button type="submit" className="btn-primary py-1.5 text-xs" disabled={busy || !label.trim()}>
            <Plus className="h-3.5 w-3.5" /> Genera chiave API
          </button>
        </form>

        {createdKey && (
          <div className="rounded-xl border border-ok/40 bg-ok/10 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2 font-semibold text-ok">
              <span>Chiave creata! Copiala ora (non verrà più mostrata):</span>
              <button type="button" onClick={copyRaw} className="btn-ghost py-1 text-xs">
                {copied ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copiata' : 'Copia'}
              </button>
            </div>
            <pre className="mt-2 overflow-x-auto rounded-lg border border-ok/25 bg-bg/70 px-3 py-2 font-mono text-xs text-fg select-all">
              {createdKey}
            </pre>
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-lg border border-crit/30 bg-crit/10 px-3 py-2 text-xs text-crit">
            {error}
          </p>
        )}

        {keys.length > 0 ? (
          <ul className="divide-y divide-line/70 rounded-xl border border-line">
            {keys.map((k) => (
              <li
                key={k.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-medium text-fg">
                    <KeyRound className="h-3.5 w-3.5 shrink-0 text-accent-text" />
                    <span className="truncate">{k.label}</span>
                    <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-muted">
                      {k.prefix}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-faint">
                    Creata {ago(k.createdAt)}
                    {k.lastUsedAt ? ` · usata ${ago(k.lastUsedAt)}` : ' · mai usata'}
                    {k.expiresAt ? ` · scade ${dateTime(k.expiresAt)}` : ' · senza scadenza'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => revokeKey(k.id)}
                  aria-label={`Revoca chiave ${k.label}`}
                  className="btn-ghost px-2 py-1 text-xs text-crit hover:bg-crit/10"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Revoca
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-faint">
            Nessuna chiave API attiva: gli endpoint <span className="font-mono">/api/v1/status</span> e{' '}
            <span className="font-mono">/metrics</span> restano bloccati fino alla creazione di una chiave.
          </p>
        )}
      </div>
    </Card>
  );
}
