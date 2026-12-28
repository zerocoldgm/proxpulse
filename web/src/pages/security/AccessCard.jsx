import { useState } from 'react';
import { Clock, Plus, ShieldCheck, X } from 'lucide-react';
import { api } from '../../api.js';
import { Card, CardHeader, Field, StatusBadge } from '../../components/ui.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { PasswordField } from '../../components/PasswordField.jsx';
import { until } from '../../format.js';

/**
 * Indirizzi da cui si può aprire il pannello, con etichetta leggibile (es. "Ufficio", "Casa")
 * e scadenza automatica per gli sblocchi mobili 4G.
 * @param {{ access: { restricted: boolean, mine: string, fixed: string[], entries: string[], items?: { ip: string, label: string, expiresAt: string | null, fixed: boolean }[] }, onSaved: () => void }} props
 */
export function AccessCard({ access, onSaved }) {
  const initialDynamic = (
    access.items || access.entries.map((ip) => ({ ip, label: '', expiresAt: null, fixed: false }))
  )
    .filter((x) => !x.fixed)
    .map(({ ip, label, expiresAt }) => ({ ip, label: label || '', expiresAt: expiresAt || null }));
  const fixedItems = (
    access.items || access.fixed.map((ip) => ({ ip, label: 'Fisso (.env)', expiresAt: null, fixed: true }))
  ).filter((x) => x.fixed);

  const [items, setItems] = useState(initialDynamic);
  const [adding, setAdding] = useState('');
  const [addingLabel, setAddingLabel] = useState('');
  const [password, setPassword] = useState('');
  const [busy, result, run] = useAction();

  const listedIps = [...fixedItems.map((x) => x.ip), ...items.map((x) => x.ip)];
  const sig = (list) => list.map((x) => `${x.ip}|${x.label}|${x.expiresAt || ''}`).join(',');
  const changed = sig(items) !== sig(initialDynamic);

  const add = (/** @type {string} */ ipRaw, labelRaw = '') => {
    const ip = ipRaw.trim();
    const label = labelRaw.trim().slice(0, 40);
    if (ip && !listedIps.includes(ip)) setItems([...items, { ip, label, expiresAt: null }]);
    setAdding('');
    setAddingLabel('');
  };

  const save = (/** @type {import('react').FormEvent} */ e) => {
    e.preventDefault();
    run(async () => {
      const saved = await api.put('/access', { entries: items, password });
      const next = (
        saved.items || saved.entries.map((ip) => ({ ip, label: '', expiresAt: null, fixed: false }))
      )
        .filter((x) => !x.fixed)
        .map(({ ip, label, expiresAt }) => ({ ip, label: label || '', expiresAt: expiresAt || null }));
      setItems(next);
      setPassword('');
      onSaved();
      return saved.restricted
        ? 'Salvato: da ora il pannello risponde solo a questi indirizzi.'
        : 'Salvato: il pannello è raggiungibile da qualsiasi indirizzo.';
    });
  };

  const allListed = [...fixedItems, ...items.map((x) => ({ ...x, fixed: false }))];

  return (
    <Card>
      <CardHeader
        icon={ShieldCheck}
        title="Indirizzi ammessi"
        subtitle="IP fissi dell’ufficio e accessi temporanei attivi"
        right={
          <StatusBadge
            status={access.restricted ? 'ok' : 'warning'}
            label={access.restricted ? 'Limite attivo' : 'Nessun limite'}
          />
        }
      />
      <form onSubmit={save} className="space-y-4 p-5">
        <p className="text-sm text-muted">
          Con l’IP fisso dell’ufficio in elenco, il pannello è invisibile al resto di internet. Gli agent
          delle sedi inviano sempre da qualsiasi rete; per entrare da 4G usa la scheda{' '}
          <span className="font-medium text-fg">Accesso Mobile / 4G</span>.
        </p>

        {allListed.length ? (
          <ul
            aria-label="Indirizzi ammessi"
            className="divide-y divide-line/70 rounded-xl border border-line"
          >
            {allListed.map((entry) => (
              <li key={entry.ip} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-all font-mono text-sm font-medium text-fg">{entry.ip}</span>
                    {entry.label && (
                      <span className="rounded-md bg-surface-3 px-1.5 py-0.5 text-[11px] font-medium text-muted">
                        {entry.label}
                      </span>
                    )}
                    {entry.ip === access.mine && <span className="text-xs font-medium text-ok">il tuo</span>}
                  </div>
                  {entry.expiresAt && (
                    <div className="mt-0.5 flex items-center gap-1 text-[11px] text-info">
                      <Clock className="h-3 w-3" /> Temporaneo · scade alle {until(entry.expiresAt)}
                    </div>
                  )}
                </div>
                {entry.fixed ? (
                  <span
                    className="text-xs text-faint"
                    title="Impostato sul server (ADMIN_ALLOW_IPS nel file .env)"
                  >
                    fisso
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn-ghost px-2 py-1.5"
                    aria-label={`Rimuovi ${entry.ip}`}
                    onClick={() => setItems(items.filter((x) => x.ip !== entry.ip))}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-warn/30 bg-warn/10 px-4 py-3 text-sm text-warn">
            Nessun indirizzo in elenco: chiunque conosca l'indirizzo del pannello può arrivare alla pagina di
            accesso.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted">
            Sei collegato da <span className="font-mono text-fg">{access.mine}</span>
          </span>
          {!listedIps.includes(access.mine) && (
            <button
              type="button"
              className="btn-ghost px-2.5 py-1.5 text-xs"
              onClick={() => add(access.mine, allListed.length === 0 ? 'Ufficio' : '')}
            >
              <Plus className="h-3.5 w-3.5" /> Aggiungi il mio indirizzo
            </button>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-5">
          <div className="sm:col-span-3">
            <Field label="Altro indirizzo o rete" hint="Es. 203.0.113.7 o 203.0.113.0/24">
              <input
                className="input font-mono"
                value={adding}
                onChange={(e) => setAdding(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  add(adding, addingLabel);
                }}
              />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Nome (opzionale)" hint="Es. Ufficio, Casa">
              <div className="flex gap-2">
                <input
                  className="input"
                  maxLength={40}
                  value={addingLabel}
                  onChange={(e) => setAddingLabel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    add(adding, addingLabel);
                  }}
                />
                <button
                  type="button"
                  className="btn-ghost shrink-0"
                  onClick={() => add(adding, addingLabel)}
                  disabled={!adding.trim()}
                >
                  Aggiungi
                </button>
              </div>
            </Field>
          </div>
        </div>

        {changed && (
          <PasswordField
            value={password}
            onChange={setPassword}
            hint="Richiesta di nuovo per cambiare chi può aprire il pannello"
          />
        )}
        <ActionResult result={result} />
        <button className="btn-primary" disabled={busy || !changed}>
          Salva
        </button>
      </form>
    </Card>
  );
}
