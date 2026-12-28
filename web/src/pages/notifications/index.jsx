import { useState } from 'react';
import { BellRing, History, Mail, Send, SlidersHorizontal, Webhook } from 'lucide-react';
import { api, errorText } from '../../api.js';
import { Card, CardHeader, Field, PageHeader, Toggle } from '../../components/ui.jsx';
import { ActionResult } from '../../components/feedback.jsx';
import { Loading, useApi } from '../../useApi.jsx';
import { ChannelCard, TelegramChats } from './ChannelCard.jsx';
import { HeartbeatCard } from './HeartbeatCard.jsx';
import { Deliveries } from './Deliveries.jsx';

const SECRET = { email: 'password', telegram: 'token' };

const REMINDERS = [
  [0, 'Mai'],
  [6, 'Ogni 6 ore'],
  [12, 'Ogni 12 ore'],
  [24, 'Ogni giorno'],
  [48, 'Ogni 2 giorni'],
];

export default function Notifications() {
  // consegne e controllo esterno si aggiornano ogni 10 s; il form resta quello che si sta modificando
  const { data, error, reload } = useApi('/notifications', { refreshMs: 10000 });
  const [edited, setForm] = useState(/** @type {any} */ (null));
  const [secrets, setSecrets] = useState({ email: '', telegram: '' });
  const [save, setSave] = useState(
    /** @type {import('../../components/feedback.jsx').Outcome | null} */ (null),
  );

  if (!data) return <Loading error={error} />;
  const form = edited ?? data.settings;
  const { deliveries, heartbeat: beat } = data;

  const set = (ch, key) => (e) =>
    setForm({ ...form, [ch]: { ...form[ch], [key]: e?.target ? e.target.value : e } });
  const withSecret = (ch) => (SECRET[ch] ? { ...form[ch], [SECRET[ch]]: secrets[ch] } : form[ch]);
  const test = (ch) =>
    api.post('/notifications/test', { channel: ch, config: withSecret(ch) }).finally(reload);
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
      setSave({ ok: false, text: errorText(err) });
    }
  };

  const active = ['email', 'telegram', 'webhook'].filter((ch) => form[ch].enabled);

  return (
    <form onSubmit={submit}>
      <PageHeader
        icon={Send}
        iconTone="blue"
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
        <ActionResult inline result={save?.loading ? null : save} />
      </div>

      <Card>
        <CardHeader icon={History} title="Ultimi invii" subtitle="Notifiche e prove, con eventuali errori" />
        <Deliveries items={deliveries} />
      </Card>
    </form>
  );
}
