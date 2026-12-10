import { useCallback, useEffect, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  HeartPulse,
  History,
  Loader2,
  Mail,
  Search,
  Send,
  SlidersHorizontal,
  Webhook,
  XCircle,
} from 'lucide-react';
import { api } from '../api.js';
import { dateTime } from '../format.js';
import { Card, CardHeader, Field, PageHeader, StatusBadge, Toggle } from '../components/ui.jsx';

const CHANNEL_LABEL = { email: 'Email', telegram: 'Telegram', webhook: 'Webhook' };
const SECRET = { email: 'password', telegram: 'token' };
const REMINDERS = [
  [0, 'Mai'],
  [6, 'Ogni 6 ore'],
  [12, 'Ogni 12 ore'],
  [24, 'Ogni giorno'],
  [48, 'Ogni 2 giorni'],
];

function Result({ result }) {
  if (!result) return null;
  if (result.loading)
    return (
      <span className="flex items-center gap-2 text-sm text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Invio in corso…
      </span>
    );
  const Icon = result.ok ? CheckCircle2 : XCircle;
  return (
    <span className={`flex items-start gap-2 text-sm ${result.ok ? 'text-ok' : 'text-crit'}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" /> {result.text}
    </span>
  );
}

/** Scheda di un canale: attivazione, campi e pulsante "Invia prova". */
function ChannelCard({ channel, icon, subtitle, value, onToggle, onTest, children }) {
  const [result, setResult] = useState(null);
  const test = async () => {
    setResult({ loading: true });
    try {
      await onTest();
      setResult({ ok: true, text: 'Messaggio di prova inviato: controlla che sia arrivato.' });
    } catch (err) {
      setResult({ ok: false, text: err.message });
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
          <Result result={result} />
        </div>
      </div>
    </Card>
  );
}

function TelegramChats({ token, onPick }) {
  const [state, setState] = useState(null);
  const find = async () => {
    setState({ loading: true });
    try {
      const { chats } = await api.post('/notifications/telegram/chats', { token });
      setState({ chats });
    } catch (err) {
      setState({ error: err.message });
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

/** Controllo esterno: un servizio come healthchecks.io avvisa se ProxPulse smette di funzionare. */
function HeartbeatCard({ value, status, onChange }) {
  const [result, setResult] = useState(null);
  const test = async () => {
    setResult({ loading: true });
    try {
      await api.post('/notifications/heartbeat/test', { url: value.url });
      setResult({ ok: true, text: 'Chiamata riuscita: nel servizio esterno il controllo risulta attivo.' });
    } catch (err) {
      setResult({ ok: false, text: err.message });
    }
  };
  return (
    <Card className="xl:col-span-2">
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
      <div className="grid gap-6 p-5 lg:grid-cols-2">
        <div className="space-y-2 text-sm text-muted">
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
            <Result result={result} />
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

function Deliveries({ items }) {
  if (!items.length) return <p className="px-5 py-6 text-sm text-muted">Nessun invio dall'ultimo avvio.</p>;
  return (
    <ul className="divide-y divide-line/70">
      {items.map((d, i) => (
        <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-sm">
          <span className="w-28 shrink-0 text-xs tabular-nums text-faint">{dateTime(d.at)}</span>
          <StatusBadge status={d.ok ? 'ok' : 'critical'} label={d.ok ? 'Inviato' : 'Non riuscito'} />
          <span className="w-20 text-xs text-muted">
            {CHANNEL_LABEL[d.channel]}
            {d.test ? ' (prova)' : ''}
          </span>
          <span className="min-w-0 flex-1 truncate">{d.subject}</span>
          {!d.ok && (
            <span className="w-full pl-32 text-xs text-crit">
              {d.error}
              {d.retryIn !== undefined && ` — nuovo tentativo tra ${Math.round(d.retryIn / 1000)} s`}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function Notifications() {
  const [form, setForm] = useState(null);
  const [secrets, setSecrets] = useState({ email: '', telegram: '' });
  const [deliveries, setDeliveries] = useState([]);
  const [beat, setBeat] = useState({});
  const [save, setSave] = useState(null);

  const load = useCallback(
    (withForm) =>
      api.get('/notifications').then((d) => {
        if (withForm) setForm(d.settings);
        setDeliveries(d.deliveries);
        setBeat(d.heartbeat);
      }),
    [],
  );
  useEffect(() => {
    load(true).catch((err) => setSave({ ok: false, text: err.message }));
    const timer = setInterval(() => load(false).catch(() => {}), 10000);
    return () => clearInterval(timer);
  }, [load]);

  if (!form) return <p className="text-sm text-muted">Caricamento…</p>;

  const set = (ch, key) => (e) =>
    setForm({ ...form, [ch]: { ...form[ch], [key]: e?.target ? e.target.value : e } });
  const withSecret = (ch) => (SECRET[ch] ? { ...form[ch], [SECRET[ch]]: secrets[ch] } : form[ch]);
  const test = (ch) =>
    api.post('/notifications/test', { channel: ch, config: withSecret(ch) }).finally(() => load(false));
  const secretPlaceholder = (ch) => (form[ch].hasSecret ? '•••••••• (salvata)' : '');

  const submit = async (e) => {
    e.preventDefault();
    setSave({ loading: true });
    try {
      const body = { ...form, email: withSecret('email'), telegram: withSecret('telegram') };
      const { settings } = await api.put('/notifications', body);
      setForm(settings);
      setSecrets({ email: '', telegram: '' });
      setSave({ ok: true, text: 'Impostazioni salvate.' });
    } catch (err) {
      setSave({ ok: false, text: err.message });
    }
  };

  const active = ['email', 'telegram', 'webhook'].filter((ch) => form[ch].enabled);

  return (
    <form onSubmit={submit}>
      <PageHeader
        title="Notifiche"
        subtitle="Un avviso quando un server va offline, un disco si guasta o un RAID si degrada"
        right={
          <button className="btn-primary" disabled={save?.loading}>
            Salva
          </button>
        }
      />
      {!active.length && (
        <p className="mb-6 rounded-xl border border-warn/30 bg-warn/10 px-4 py-3 text-sm text-warn">
          Nessun canale attivo: i problemi compaiono nel pannello ma non ricevi avvisi. Attiva almeno un
          canale, prova l'invio e premi Salva.
        </p>
      )}
      <div className="grid gap-6 xl:grid-cols-2">
        <ChannelCard
          channel="email"
          icon={Mail}
          subtitle="Tramite il server di posta (SMTP) che usi già"
          value={form.email}
          onToggle={set('email', 'enabled')}
          onTest={() => test('email')}
        >
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <Field label="Server SMTP">
                <input
                  className="input"
                  value={form.email.host}
                  onChange={set('email', 'host')}
                  placeholder="smtp.gmail.com"
                />
              </Field>
            </div>
            <Field label="Porta">
              <input
                className="input"
                type="number"
                value={form.email.port}
                onChange={set('email', 'port')}
              />
            </Field>
          </div>
          <Field label="Sicurezza della connessione">
            <select className="input" value={form.email.security} onChange={set('email', 'security')}>
              <option value="starttls">STARTTLS (di solito porta 587)</option>
              <option value="tls">SSL/TLS (di solito porta 465)</option>
              <option value="none">Nessuna (solo server di posta interni)</option>
            </select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Utente">
              <input
                className="input"
                value={form.email.user}
                onChange={set('email', 'user')}
                autoComplete="off"
              />
            </Field>
            <Field label="Password">
              <input
                className="input"
                type="password"
                value={secrets.email}
                onChange={(e) => setSecrets({ ...secrets, email: e.target.value })}
                placeholder={secretPlaceholder('email')}
                autoComplete="new-password"
              />
            </Field>
          </div>
          <Field label="Mittente">
            <input
              className="input"
              value={form.email.from}
              onChange={set('email', 'from')}
              placeholder="proxpulse@tuodominio.it"
            />
          </Field>
          <Field label="Destinatari" hint="Uno o più indirizzi separati da virgola">
            <input
              className="input"
              value={form.email.to}
              onChange={set('email', 'to')}
              placeholder="tu@tuodominio.it"
            />
          </Field>
          <p className="text-[11px] text-faint">
            Gmail e Microsoft 365 richiedono una “password per le app”, non la password normale dell'account.
          </p>
        </ChannelCard>

        <ChannelCard
          channel="telegram"
          icon={Send}
          subtitle="Avvisi immediati sul telefono"
          value={form.telegram}
          onToggle={set('telegram', 'enabled')}
          onTest={() => test('telegram')}
        >
          <ol className="list-decimal space-y-1 pl-5 text-xs text-muted">
            <li>
              In Telegram apri <span className="text-fg">@BotFather</span>, invia{' '}
              <span className="font-mono">/newbot</span> e copia il token che ti dà.
            </li>
            <li>Apri il tuo nuovo bot e scrivigli un messaggio qualsiasi (o aggiungilo a un gruppo).</li>
            <li>Incolla il token qui sotto e premi “Trova le chat”.</li>
          </ol>
          <Field label="Token del bot">
            <input
              className="input font-mono text-xs"
              type="password"
              value={secrets.telegram}
              onChange={(e) => setSecrets({ ...secrets, telegram: e.target.value })}
              placeholder={secretPlaceholder('telegram') || '123456789:AA…'}
              autoComplete="off"
            />
          </Field>
          <TelegramChats token={secrets.telegram} onPick={set('telegram', 'chatId')} />
          <Field label="Chat ID">
            <input
              className="input font-mono"
              value={form.telegram.chatId}
              onChange={set('telegram', 'chatId')}
            />
          </Field>
        </ChannelCard>

        <ChannelCard
          channel="webhook"
          icon={Webhook}
          subtitle="Per altri sistemi (n8n, Home Assistant, chat aziendali…)"
          value={form.webhook}
          onToggle={set('webhook', 'enabled')}
          onTest={() => test('webhook')}
        >
          <Field
            label="Indirizzo"
            hint="ProxPulse invia una richiesta POST con JSON: subject, text ed elenco degli eventi"
          >
            <input
              className="input font-mono text-xs"
              value={form.webhook.url}
              onChange={set('webhook', 'url')}
              placeholder="https://…"
            />
          </Field>
        </ChannelCard>

        <Card>
          <CardHeader icon={SlidersHorizontal} title="Cosa notificare" />
          <div className="space-y-4 p-5 text-sm">
            <div>
              <p className="mb-1.5 font-medium">Sempre</p>
              <p className="text-muted">
                Server o nodo offline, disco guasto, pool ZFS o RAID hardware degradato, disco mancante,
                cluster senza quorum, storage oltre il 95%.
              </p>
            </div>
            <Toggle
              checked={form.rules.warnings}
              onChange={(v) => setForm({ ...form, rules: { ...form.rules, warnings: v } })}
              label="Anche gli avvisi “attenzione” (disco in ricostruzione o con errori, SSD usurato, backup fallito, storage oltre l'85%)"
            />
            <Toggle
              checked={form.rules.resolved}
              onChange={(v) => setForm({ ...form, rules: { ...form.rules, resolved: v } })}
              label="Avvisa anche quando un problema si risolve"
            />
            <Field label="Promemoria per i problemi critici ancora aperti">
              <select
                className="input"
                value={form.rules.reminderHours}
                onChange={(e) =>
                  setForm({ ...form, rules: { ...form.rules, reminderHours: Number(e.target.value) } })
                }
              >
                {REMINDERS.map(([h, label]) => (
                  <option key={h} value={h}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </Card>

        <HeartbeatCard
          value={form.heartbeat}
          status={beat}
          onChange={(heartbeat) => setForm({ ...form, heartbeat })}
        />
      </div>

      <div className="my-6 flex flex-wrap items-center gap-4">
        <button className="btn-primary" disabled={save?.loading}>
          <BellRing className="h-4 w-4" /> Salva impostazioni
        </button>
        <Result result={save?.loading ? null : save} />
      </div>

      <Card>
        <CardHeader icon={History} title="Ultimi invii" subtitle="Notifiche e prove, con eventuali errori" />
        <Deliveries items={deliveries} />
      </Card>
    </form>
  );
}
