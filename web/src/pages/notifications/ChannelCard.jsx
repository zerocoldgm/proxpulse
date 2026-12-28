import { useState } from 'react';
import { CheckCircle2, Search, Send } from 'lucide-react';
import { api, errorText } from '../../api.js';
import { StatusBadge, Toggle } from '../../components/ui.jsx';
import { ActionResult } from '../../components/feedback.jsx';

export const CHANNEL_LABEL = { email: 'Email', telegram: 'Telegram', webhook: 'Webhook' };

const TONE_MAP = {
  telegram: 'from-[#0ea5e9] to-[#2563eb] shadow-[0_6px_16px_-6px_rgb(14_165_233/0.6)]',
  email: 'from-[#6366f1] to-[#4f46e5] shadow-[0_6px_16px_-6px_rgb(99_102_241/0.6)]',
  webhook: 'from-[#8b5cf6] to-[#7c3aed] shadow-[0_6px_16px_-6px_rgb(139_92_246/0.6)]',
};

/** Scheda visuale di un canale notifica: stato immediato, configurazione guidata e "Invia prova". */
export function ChannelCard({
  id,
  channel,
  icon: Icon,
  subtitle,
  value,
  lastDelivery,
  onToggle,
  onTest,
  children,
}) {
  const [result, setResult] = useState(
    /** @type {import('../../components/feedback.jsx').Outcome | null} */ (null),
  );
  const test = async () => {
    setResult({ loading: true });
    try {
      await onTest();
      setResult({ ok: true, text: 'Messaggio di prova inviato: controlla che sia arrivato.' });
    } catch (err) {
      setResult({ ok: false, text: errorText(err) });
    }
  };
  return (
    <section
      id={id}
      aria-label={`Canale ${CHANNEL_LABEL[channel]}`}
      className={`card scroll-mt-20 overflow-hidden transition-colors ${
        value.enabled ? 'border-accent/40' : ''
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-2/45 px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white ${
              value.enabled ? TONE_MAP[channel] || TONE_MAP.email : 'from-surface-3 to-surface-3 text-muted'
            }`}
            aria-hidden="true"
          >
            <Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-fg">{CHANNEL_LABEL[channel]}</h2>
              <StatusBadge
                status={value.enabled ? 'ok' : 'disabled'}
                label={value.enabled ? 'Attivo' : 'Spento'}
              />
            </div>
            <p className="mt-0.5 truncate text-xs text-muted">{subtitle}</p>
          </div>
        </div>
        <Toggle checked={value.enabled} onChange={onToggle} label={value.enabled ? 'Attivo' : 'Attiva'} />
      </div>

      <div className="space-y-4 p-5">
        {children}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/70 pt-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-ghost text-xs" onClick={test}>
              <Send className="h-3.5 w-3.5 text-accent-text" /> Invia notifica di prova
            </button>
            <ActionResult inline result={result} />
          </div>
          {lastDelivery && (
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                lastDelivery.ok ? 'text-ok' : 'text-crit'
              }`}
            >
              {lastDelivery.ok && <CheckCircle2 className="h-3.5 w-3.5" />}
              Ultimo invio: {lastDelivery.ok ? 'OK' : 'Errore'}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

export function TelegramChats({ token, onPick }) {
  const [state, setState] = useState(
    /** @type {{ loading?: boolean, chats?: any[], error?: string } | null} */ (null),
  );
  const find = async () => {
    setState({ loading: true });
    try {
      const { chats } = await api.post('/notifications/telegram/chats', { token });
      setState({ chats });
    } catch (err) {
      setState({ error: errorText(err) });
    }
  };
  return (
    <div className="space-y-2">
      <button
        type="button"
        className="btn-ghost border-accent/35 text-xs text-accent-text"
        onClick={find}
        disabled={state?.loading}
      >
        <Search className="h-3.5 w-3.5" />{' '}
        {state?.loading ? 'Ricerca chat in corso…' : 'Trova le chat automaticamente'}
      </button>
      {state?.error && <p className="text-xs text-crit">{state.error}</p>}
      {state?.chats &&
        (state.chats.length ? (
          <ul className="divide-y divide-line/70 overflow-hidden rounded-xl border border-line bg-surface-2/40">
            {state.chats.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onPick(c.id)}
                  className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs transition hover:bg-accent/10"
                >
                  <span className="font-semibold text-fg">{c.name || 'Chat senza nome'}</span>
                  <span className="font-mono text-[11px] text-muted">
                    {c.id} · {c.type === 'private' ? 'privata' : 'gruppo'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-warn">
            Nessuna chat trovata: scrivi un messaggio qualsiasi al bot su Telegram e riprova.
          </p>
        ))}
    </div>
  );
}
