import { useState } from 'react';
import { HeartPulse, Send } from 'lucide-react';
import { api, errorText } from '../../api.js';
import { dateTime } from '../../format.js';
import { Card, CardHeader, Field, Toggle } from '../../components/ui.jsx';
import { ActionResult } from '../../components/feedback.jsx';

/** Controllo esterno: un servizio come healthchecks.io avvisa se ProxPulse smette di funzionare. */
export function HeartbeatCard({ value, status, onChange }) {
  const [result, setResult] = useState(
    /** @type {import('../../components/feedback.jsx').Outcome | null} */ (null),
  );
  const test = async () => {
    setResult({ loading: true });
    try {
      await api.post('/notifications/heartbeat/test', { url: value.url });
      setResult({ ok: true, text: 'Chiamata riuscita: nel servizio esterno il controllo risulta attivo.' });
    } catch (err) {
      setResult({ ok: false, text: errorText(err) });
    }
  };
  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader
        icon={HeartPulse}
        title="Controllo esterno"
        subtitle="Un avviso anche se si ferma ProxPulse stesso (VPS spenta o bloccata)"
        right={
          <Toggle
            checked={value.enabled}
            onChange={(v) => onChange({ ...value, enabled: v })}
            label="Attivo"
          />
        }
      />
      <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-2">
        <div className="min-w-0 space-y-2 text-sm text-muted">
          <p>
            Se la VPS si spegne, ProxPulse non può avvisarti. Ogni minuto ProxPulse “bussa” a un servizio
            esterno: se smette, è quel servizio a mandarti un'email o un messaggio.
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-xs">
            <li>
              Crea un account gratuito su <span className="text-fg">healthchecks.io</span> e premi “Add
              Check”.
            </li>
            <li>Imposta Period 5 minuti e Grace 5 minuti, poi copia l'indirizzo di ping (hc-ping.com/…).</li>
            <li>Incollalo qui, premi “Invia ping di prova”, attiva e salva.</li>
          </ol>
          <p className="text-xs text-faint">
            Va bene anche Uptime Kuma: monitor di tipo “Push”, con il suo indirizzo.
          </p>
        </div>
        <div className="space-y-4">
          <Field label="Indirizzo di ping">
            <input
              className="input font-mono text-xs"
              value={value.url}
              onChange={(e) => onChange({ ...value, url: e.target.value })}
              placeholder="https://hc-ping.com/…"
            />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-ghost" onClick={test}>
              <Send className="h-4 w-4" /> Invia ping di prova
            </button>
            <ActionResult inline result={result} />
          </div>
          {value.enabled && (status.lastOkAt || status.lastError) && (
            <p className={`text-xs ${status.lastError ? 'text-crit' : 'text-ok'}`}>
              {status.lastError
                ? `Ultima chiamata non riuscita (${dateTime(status.lastErrorAt)}): ${status.lastError}`
                : `Ultima chiamata riuscita: ${dateTime(status.lastOkAt)}`}
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
