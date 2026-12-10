import { useState } from 'react';
import { Search, Send } from 'lucide-react';
import { api, errorText } from '../../api.js';
import { Card, CardHeader, Toggle } from '../../components/ui.jsx';
import { ActionResult } from '../../components/feedback.jsx';

export const CHANNEL_LABEL = { email: 'Email', telegram: 'Telegram', webhook: 'Webhook' };

/** Scheda di un canale: attivazione, campi e pulsante "Invia prova". */
export function ChannelCard({ channel, icon, subtitle, value, onToggle, onTest, children }) {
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
    <Card>
      <CardHeader
        icon={icon}
        title={CHANNEL_LABEL[channel]}
        subtitle={subtitle}
        right={<Toggle checked={value.enabled} onChange={onToggle} label="Attivo" />}
      />
      <div className="space-y-4 p-5">
        {children}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn-ghost" onClick={test}>
            <Send className="h-4 w-4" /> Invia prova
          </button>
          <ActionResult inline result={result} />
        </div>
      </div>
    </Card>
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
      <button type="button" className="btn-ghost" onClick={find} disabled={state?.loading}>
        <Search className="h-4 w-4" /> Trova le chat
      </button>
      {state?.error && <p className="text-sm text-crit">{state.error}</p>}
      {state?.chats &&
        (state.chats.length ? (
          <ul className="divide-y divide-line/70 overflow-hidden rounded-xl border border-line">
            {state.chats.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onPick(c.id)}
                  className="flex w-full items-center justify-between px-4 py-2 text-left text-sm hover:bg-surface-2"
                >
                  <span>{c.name || 'Chat senza nome'}</span>
                  <span className="font-mono text-xs text-muted">
                    {c.id} · {c.type === 'private' ? 'privata' : 'gruppo'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-warn">
            Nessuna chat trovata: scrivi un messaggio qualsiasi al bot su Telegram e riprova.
          </p>
        ))}
    </div>
  );
}
