import { useState } from 'react';
import { Plus, ShieldCheck, X } from 'lucide-react';
import { api } from '../../api.js';
import { Card, CardHeader, Field, StatusBadge } from '../../components/ui.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { PasswordField } from '../../components/PasswordField.jsx';

/**
 * Indirizzi da cui si può aprire il pannello. `access` è la risposta di /api/access:
 * `fixed` sono quelli impostati sul server (.env), `entries` quelli scelti qui, `mine` l'indirizzo di chi guarda.
 * @param {{ access: { restricted: boolean, mine: string, fixed: string[], entries: string[] }, onSaved: () => void }} props
 */
export function AccessCard({ access, onSaved }) {
  const [entries, setEntries] = useState(access.entries);
  const [adding, setAdding] = useState('');
  const [password, setPassword] = useState('');
  const [busy, result, run] = useAction();

  const listed = [...access.fixed, ...entries];
  const changed = entries.join() !== access.entries.join();
  const add = (/** @type {string} */ entry) => {
    const text = entry.trim();
    if (text && !listed.includes(text)) setEntries([...entries, text]);
    setAdding('');
  };

  const save = (/** @type {import('react').FormEvent} */ e) => {
    e.preventDefault();
    run(async () => {
      const saved = await api.put('/access', { entries, password });
      setEntries(saved.entries); // come li ha salvati il server (senza doppioni né spazi)
      setPassword('');
      onSaved();
      return saved.restricted
        ? 'Salvato: da ora il pannello risponde solo a questi indirizzi.'
        : 'Salvato: il pannello è raggiungibile da qualsiasi indirizzo.';
    });
  };

  return (
    <Card>
      <CardHeader
        icon={ShieldCheck}
        title="Indirizzi ammessi"
        subtitle="Da ogni altro indirizzo il pannello non risponde"
        right={
          <StatusBadge
            status={access.restricted ? 'ok' : 'warning'}
            label={access.restricted ? 'Limite attivo' : 'Nessun limite'}
          />
        }
      />
      <form onSubmit={save} className="space-y-4 p-5">
        <p className="text-sm text-muted">
          Con almeno un indirizzo in elenco, login e pannello rispondono solo da lì: una password rubata da
          sola non basta. I nodi delle sedi continuano a inviare i dati da qualsiasi connessione.
        </p>

        {listed.length ? (
          <ul
            aria-label="Indirizzi ammessi"
            className="divide-y divide-line/70 rounded-xl border border-line"
          >
            {access.fixed.map((entry) => (
              <li key={entry} className="flex items-center gap-3 px-4 py-2.5">
                <span className="flex-1 break-all font-mono text-sm">{entry}</span>
                <span
                  className="text-xs text-faint"
                  title="Impostato sul server (ADMIN_ALLOW_IPS nel file .env)"
                >
                  fisso
                </span>
              </li>
            ))}
            {entries.map((entry) => (
              <li key={entry} className="flex items-center gap-3 px-4 py-2.5">
                <span className="flex-1 break-all font-mono text-sm">{entry}</span>
                {entry === access.mine && <span className="text-xs text-ok">il tuo</span>}
                <button
                  type="button"
                  className="btn-ghost px-2 py-1.5"
                  aria-label={`Rimuovi ${entry}`}
                  onClick={() => setEntries(entries.filter((x) => x !== entry))}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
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
          {!listed.includes(access.mine) && (
            <button
              type="button"
              className="btn-ghost px-2.5 py-1.5 text-xs"
              onClick={() => add(access.mine)}
            >
              <Plus className="h-3.5 w-3.5" /> Aggiungi il mio indirizzo
            </button>
          )}
        </div>

        <Field label="Altro indirizzo o rete" hint="Ad esempio 203.0.113.7 oppure 203.0.113.0/24">
          <div className="flex gap-2">
            <input
              className="input font-mono"
              value={adding}
              onChange={(e) => setAdding(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                add(adding);
              }}
            />
            <button
              type="button"
              className="btn-ghost shrink-0"
              onClick={() => add(adding)}
              disabled={!adding.trim()}
            >
              Aggiungi
            </button>
          </div>
        </Field>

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
