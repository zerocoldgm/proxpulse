import { useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  ChevronDown,
  Filter,
  HeartPulse,
  History,
  Mail,
  MessageSquare,
  Moon,
  Save,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Webhook,
} from 'lucide-react';
import { api, errorText } from '../../api.js';
import { notifyToast } from '../../toast.jsx';
import { Card, CardHeader, Field, PageHeader, StatusDot, Toggle } from '../../components/ui.jsx';
import { ActionResult } from '../../components/feedback.jsx';
import { Loading, useApi } from '../../useApi.jsx';
import { ChannelCard, TelegramChats } from './ChannelCard.jsx';
import { HeartbeatCard } from './HeartbeatCard.jsx';
import { Deliveries } from './Deliveries.jsx';
import { RecurringMaintenanceCard, WeeklyDigestCard } from './SchedulesAndDigest.jsx';
import { ThresholdsCard } from './ThresholdsCard.jsx';

const SECRET = { email: 'password', telegram: 'token' };

const REMINDERS = [
  [0, 'Mai'],
  [6, 'Ogni 6h'],
  [12, 'Ogni 12h'],
  [24, 'Ogni giorno'],
  [48, 'Ogni 2g'],
];

const SMTP_PRESETS = [
  { id: 'gmail', label: 'Gmail', host: 'smtp.gmail.com', port: 587, security: 'starttls' },
  { id: 'm365', label: 'Microsoft 365', host: 'smtp.office365.com', port: 587, security: 'starttls' },
  { id: 'aruba', label: 'Aruba', host: 'smtps.aruba.it', port: 465, security: 'tls' },
  { id: 'brevo', label: 'Brevo / SMTP', host: 'smtp-relay.brevo.com', port: 587, security: 'starttls' },
];

export default function Notifications() {
  // consegne e controllo esterno si aggiornano ogni 10 s; il form resta quello che si sta modificando
  const { data, error, reload } = useApi('/notifications', { refreshMs: 10000 });
  const [edited, setForm] = useState(/** @type {any} */ (null));
  const [showFilters, setShowFilters] = useState(false);
  const [secrets, setSecrets] = useState({ email: '', telegram: '' });
  const [save, setSave] = useState(
    /** @type {import('../../components/feedback.jsx').Outcome | null} */ (null),
  );

  if (!data) return <Loading error={error} />;
  const form = edited ?? data.settings;
  const quiet = form.rules?.quietHours || { enabled: false, from: '23:00', to: '07:00', allowCritical: true };
  const digest = form.rules?.digest || { enabled: false, weekday: 1, time: '08:30' };
  const mutedTagsText = Array.isArray(form.rules?.mutedTags)
    ? form.rules.mutedTags.join(', ')
    : String(form.rules?.mutedTags || '');
  const mutedSitesText = Array.isArray(form.rules?.mutedSites)
    ? form.rules.mutedSites.join(', ')
    : String(form.rules?.mutedSites || '');
  const hasFilters = Boolean(mutedTagsText.trim() || mutedSitesText.trim());
  const { deliveries, heartbeat: beat, schedules = [] } = data;
  const dirty = edited !== null || Boolean(secrets.email || secrets.telegram);

  const set = (ch, key) => (e) =>
    setForm({ ...form, [ch]: { ...form[ch], [key]: e?.target ? e.target.value : e } });
  const setRule = (patch) => setForm({ ...form, rules: { ...form.rules, ...patch } });
  const setQuiet = (patch) =>
    setForm({ ...form, rules: { ...form.rules, quietHours: { ...quiet, ...patch } } });
  const setDigest = (next) => setForm({ ...form, rules: { ...form.rules, digest: next } });

  const applySmtpPreset = (p) =>
    setForm({
      ...form,
      email: { ...form.email, host: p.host, port: p.port, security: p.security },
    });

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
      setForm(null);
      setSecrets({ email: '', telegram: '' });
      setSave({ ok: true, text: 'Impostazioni notifiche salvate con successo.' });
      notifyToast('Impostazioni notifiche salvate');
      await reload();
      if (!settings) return;
    } catch (err) {
      setSave({ ok: false, text: errorText(err) });
    }
  };

  const active = ['telegram', 'email', 'webhook'].filter((ch) => form[ch].enabled);
  const lastOf = (ch) => deliveries.find((d) => d.channel === ch) || null;
  const isDiscordUrl = /discord(?:app)?\.com\/api\/webhooks\//i.test(form.webhook.url || '');

  const overviewTiles = [
    {
      id: 'ch-telegram',
      name: 'Telegram',
      desc: 'Istantaneo su smartphone',
      icon: Send,
      enabled: form.telegram.enabled,
      last: lastOf('telegram'),
    },
    {
      id: 'ch-email',
      name: 'Email SMTP',
      desc: 'In casella di posta',
      icon: Mail,
      enabled: form.email.enabled,
      last: lastOf('email'),
    },
    {
      id: 'ch-webhook',
      name: 'Webhook',
      desc: 'Discord, Slack, n8n…',
      icon: Webhook,
      enabled: form.webhook.enabled,
      last: lastOf('webhook'),
    },
    {
      id: 'ch-heartbeat',
      name: 'Controllo esterno',
      desc: 'Avvisa se cade la VPS',
      icon: HeartPulse,
      enabled: form.heartbeat.enabled,
      last: beat?.lastOkAt ? { ok: !beat.lastError } : null,
    },
  ];

  return (
    <div className="space-y-6">
      <form onSubmit={submit} className="space-y-6">
        <PageHeader
          icon={Send}
          iconTone="blue"
          title="Notifiche"
          subtitle="Configura in 1 minuto dove ricevere gli allarmi, imposta la fascia silenziosa notturna e verifica ogni canale"
          right={
            <button className="btn-primary" disabled={save?.loading}>
              <Save className="h-4 w-4" /> Salva impostazioni
            </button>
          }
        />

        {/* Riepilogo visuale dei 4 canali con stato ON/OFF e salto rapido */}
        <div className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
          {overviewTiles.map((tile) => {
            const Icon = tile.icon;
            return (
              <a
                key={tile.id}
                href={`#${tile.id}`}
                className={`card group flex flex-col justify-between gap-2.5 p-4 transition hover:-translate-y-0.5 ${
                  tile.enabled
                    ? 'border-ok/40 bg-gradient-to-br from-ok/[0.08] via-surface to-surface'
                    : 'hover:border-line-strong'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`grid h-9 w-9 place-items-center rounded-xl border ${
                      tile.enabled ? 'border-ok/35 bg-ok/15 text-ok' : 'border-line bg-surface-2 text-muted'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                      tile.enabled ? 'border-ok/35 bg-ok/15 text-ok' : 'border-line bg-surface-2 text-muted'
                    }`}
                  >
                    <StatusDot status={tile.enabled ? 'ok' : 'disabled'} size="h-1.5 w-1.5" pulse={false} />
                    {tile.enabled ? 'Attivo' : 'Spento'}
                  </span>
                </div>
                <div>
                  <div className="text-sm font-bold text-fg group-hover:text-accent-text">{tile.name}</div>
                  <div className="text-xs text-muted">{tile.desc}</div>
                </div>
                {tile.last && (
                  <div className={`text-[11px] font-medium ${tile.last.ok ? 'text-ok' : 'text-crit'}`}>
                    {tile.last.ok ? 'Ultimo invio riuscito' : 'Ultimo invio in errore'}
                  </div>
                )}
              </a>
            );
          })}
        </div>

        {/* Banner modifiche non salvate o avviso nessun canale attivo */}
        {dirty && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/45 bg-accent/10 px-4 py-3 text-xs text-fg">
            <span className="inline-flex items-center gap-2 font-semibold text-accent-text">
              <Sparkles className="h-4 w-4" /> Hai modificato le impostazioni: ricordati di salvare per
              renderle attive.
            </span>
            <button className="btn-primary px-3.5 py-1.5 text-xs" disabled={save?.loading}>
              <Save className="h-3.5 w-3.5" /> Salva ora
            </button>
          </div>
        )}

        {!active.length && (
          <div className="flex items-start gap-3 rounded-2xl border border-warn/40 bg-warn/10 px-4 py-3.5 text-sm text-warn">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <span>
              Nessun canale attivo: i problemi compaiono nel pannello ma non ricevi avvisi sul telefono o via
              email. Attiva almeno un canale qui sotto, premi <strong>“Invia notifica di prova”</strong> e poi{' '}
              <strong>Salva</strong>.
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          {/* TELEGRAM (il più veloce e consigliato in cima a sinistra!) */}
          <ChannelCard
            id="ch-telegram"
            channel="telegram"
            icon={Send}
            subtitle="Consigliato: avvisi istantanei sul telefono o gruppo tecnici"
            value={form.telegram}
            lastDelivery={lastOf('telegram')}
            onToggle={set('telegram', 'enabled')}
            onTest={() => test('telegram')}
          >
            <div className="rounded-xl border border-line bg-surface-2/50 p-3.5 text-xs">
              <div className="mb-2 font-semibold text-fg">Configurazione guidata in 3 passi:</div>
              <ol className="space-y-1.5 text-muted">
                <li className="flex items-start gap-2">
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent-2 text-[10px] font-bold text-white">
                    1
                  </span>
                  <span>
                    Apri <strong className="text-fg">@BotFather</strong> su Telegram, invia{' '}
                    <code className="font-mono text-fg">/newbot</code> e copia il token.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent-2 text-[10px] font-bold text-white">
                    2
                  </span>
                  <span>Scrivi un messaggio qualsiasi al tuo nuovo bot (o aggiungilo a un gruppo).</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent-2 text-[10px] font-bold text-white">
                    3
                  </span>
                  <span>Incolla il token qui sotto e premi “Trova le chat automaticamente”.</span>
                </li>
              </ol>
            </div>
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
                placeholder="-1001234567890 o 123456789"
              />
            </Field>
          </ChannelCard>

          {/* EMAIL SMTP con preset 1-click */}
          <ChannelCard
            id="ch-email"
            channel="email"
            icon={Mail}
            subtitle="Tramite il server di posta (SMTP) aziendale o Gmail / M365 / Aruba"
            value={form.email}
            lastDelivery={lastOf('email')}
            onToggle={set('email', 'enabled')}
            onTest={() => test('email')}
          >
            <div>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
                Preset rapidi (1 clic compila server e porta)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SMTP_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applySmtpPreset(p)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                      form.email.host === p.host
                        ? 'border-accent bg-accent/15 text-accent-text'
                        : 'border-line bg-surface-2 text-muted hover:border-line-strong hover:text-fg'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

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
                <option value="starttls">STARTTLS (porta 587 · consigliato)</option>
                <option value="tls">SSL/TLS (porta 465)</option>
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
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Mittente">
                <input
                  className="input"
                  value={form.email.from}
                  onChange={set('email', 'from')}
                  placeholder="proxpulse@tuodominio.it"
                />
              </Field>
              <Field label="Destinatari" hint="Separati da virgola">
                <input
                  className="input"
                  value={form.email.to}
                  onChange={set('email', 'to')}
                  placeholder="tu@tuodominio.it"
                />
              </Field>
            </div>
            <p className="text-[11px] text-faint">
              Gmail e Microsoft 365 richiedono una “password per le app”, non la password normale
              dell'account.
            </p>
          </ChannelCard>

          {/* WEBHOOK (con auto-rilevamento Discord / Slack / n8n) */}
          <ChannelCard
            id="ch-webhook"
            channel="webhook"
            icon={Webhook}
            subtitle="Compatibile con Discord, Slack, n8n, Home Assistant e chat aziendali"
            value={form.webhook}
            lastDelivery={lastOf('webhook')}
            onToggle={set('webhook', 'enabled')}
            onTest={() => test('webhook')}
          >
            <div className="flex flex-wrap gap-1.5">
              {['Discord (auto-formato)', 'Slack', 'n8n', 'Home Assistant', 'JSON generico'].map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-[11px] text-muted"
                >
                  {tag}
                </span>
              ))}
            </div>
            <Field
              label="Indirizzo Webhook (URL)"
              hint="Se incolli un webhook Discord, ProxPulse formatta automaticamente il messaggio nel formato nativo di Discord."
            >
              <input
                className="input font-mono text-xs"
                value={form.webhook.url}
                onChange={set('webhook', 'url')}
                placeholder="https://discord.com/api/webhooks/… oppure https://…"
              />
            </Field>
            {isDiscordUrl && (
              <p className="inline-flex items-center gap-1.5 text-xs font-medium text-ok">
                <CheckCircle2 className="h-3.5 w-3.5" /> Rilevato webhook Discord: formato nativo attivo!
              </p>
            )}
          </ChannelCard>

          {/* REGOLE DI INVIO, FASCIA SILENZIOSA NOTTURNA & ANTEPRIMA LIVE */}
          <Card className="min-w-0 overflow-hidden">
            <CardHeader
              icon={SlidersHorizontal}
              title="Regole di invio & Fascia silenziosa"
              subtitle="Decidi esattamente cosa ti avvisa e quando non vuoi essere disturbato"
            />
            <div className="space-y-4 p-5 text-sm">
              {/* Emergenze critiche sempre attive */}
              <div className="flex items-start gap-3 rounded-xl border border-crit/35 bg-crit/[0.06] p-3.5 text-xs">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-crit" />
                <div>
                  <div className="flex items-center gap-2 font-bold text-fg">
                    <span>Emergenze critiche</span>
                    <span className="rounded-full border border-crit/35 bg-crit/10 px-2 py-0.5 text-[10px] font-bold uppercase text-crit">
                      Sempre attive
                    </span>
                  </div>
                  <p className="mt-0.5 text-muted">
                    Server/nodo offline, disco guasto, RAID degradato, UPS a batteria, certificato ≤ 7g,
                    storage &gt; 95%.
                  </p>
                </div>
              </div>

              {/* Interruttori visuali */}
              <div className="space-y-2.5 rounded-xl border border-line bg-surface-2/40 p-3.5">
                <Toggle
                  checked={form.rules.warnings}
                  onChange={(v) => setRule({ warnings: v })}
                  label="Invia anche avvisi “Attenzione” (SSD usurato, bond degradato, backup vecchio, storage > 85%)"
                />
                <div className="border-t border-line/60 pt-2.5">
                  <Toggle
                    checked={form.rules.resolved}
                    onChange={(v) => setRule({ resolved: v })}
                    label="Invia una conferma verde quando il problema si risolve"
                  />
                </div>
              </div>

              {/* Fascia silenziosa notturna */}
              <div
                className={`space-y-3 rounded-xl border p-3.5 transition-colors ${
                  quiet.enabled ? 'border-info/45 bg-info/[0.06]' : 'border-line bg-surface-2/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Moon className={`h-4 w-4 ${quiet.enabled ? 'text-info' : 'text-muted'}`} />
                    <span className="text-xs font-bold text-fg">Fascia silenziosa notturna</span>
                  </div>
                  <Toggle
                    checked={quiet.enabled}
                    onChange={(v) => setQuiet({ enabled: v })}
                    label={quiet.enabled ? 'Attiva' : 'Spenta'}
                  />
                </div>

                {quiet.enabled ? (
                  <div className="space-y-3 pt-1 text-xs">
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Dalle (ora inizio)">
                        <input
                          type="time"
                          className="input font-mono text-xs"
                          value={quiet.from}
                          onChange={(e) => setQuiet({ from: e.target.value })}
                        />
                      </Field>
                      <Field label="Alle (ora fine)">
                        <input
                          type="time"
                          className="input font-mono text-xs"
                          value={quiet.to}
                          onChange={(e) => setQuiet({ to: e.target.value })}
                        />
                      </Field>
                    </div>
                    <Toggle
                      checked={quiet.allowCritical !== false}
                      onChange={(v) => setQuiet({ allowCritical: v })}
                      label="Fai passare comunque le emergenze critiche (server offline, disco guasto, RAID)"
                    />
                  </div>
                ) : (
                  <p className="text-xs text-muted">
                    Attivala per silenziare gli avvisi non urgenti di notte (es. 23:00 → 07:00).
                  </p>
                )}
              </div>

              {/* Selettore visuale promemoria */}
              <div>
                <div className="mb-2 text-xs font-medium text-muted">
                  Promemoria per problemi critici ancora aperti
                </div>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Frequenza promemoria">
                  {REMINDERS.map(([h, label]) => {
                    const activePill = Number(form.rules.reminderHours) === h;
                    return (
                      <button
                        key={h}
                        type="button"
                        aria-pressed={activePill}
                        onClick={() => setRule({ reminderHours: h })}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                          activePill
                            ? 'border-[#2563eb] bg-[#2563eb] text-white'
                            : 'border-line bg-surface-2 text-muted hover:border-line-strong hover:text-fg'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Filtri opzionali: silenzia notifiche per tag o sede (collassabile: zero ingombro se non serve) */}
              <div className="rounded-xl border border-line bg-surface-2/40">
                <button
                  type="button"
                  onClick={() => setShowFilters((v) => !v)}
                  aria-expanded={showFilters || hasFilters}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-muted transition hover:text-fg"
                >
                  <span className="inline-flex items-center gap-2">
                    <Filter className="h-3.5 w-3.5" />
                    Escludi tag o sedi dalle notifiche (opzionale)
                    {hasFilters && (
                      <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent-text">
                        attivo
                      </span>
                    )}
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 transition-transform ${showFilters || hasFilters ? 'rotate-180' : ''}`}
                  />
                </button>
                {(showFilters || hasFilters) && (
                  <div className="space-y-3 border-t border-line/70 px-3.5 py-3 text-xs">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Tag silenziati (separati da virgola)">
                        <input
                          className="input text-xs"
                          value={mutedTagsText}
                          onChange={(e) => setRule({ mutedTags: e.target.value })}
                          placeholder="Es. lab, test"
                          maxLength={200}
                        />
                      </Field>
                      <Field label="Sedi silenziate (separate da virgola)">
                        <input
                          className="input text-xs"
                          value={mutedSitesText}
                          onChange={(e) => setRule({ mutedSites: e.target.value })}
                          placeholder="Es. Laboratorio"
                          maxLength={200}
                        />
                      </Field>
                    </div>
                    <p className="text-[11px] text-faint">
                      I problemi restano sempre visibili nel pannello, ma i server con questi tag o sedi non
                      inviano Telegram, Email o Webhook.
                    </p>
                  </div>
                )}
              </div>

              {/* Anteprima live di come arriva una notifica */}
              <div className="rounded-xl border border-line bg-bg/70 p-3.5 text-xs">
                <div className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-faint">
                  <MessageSquare className="h-3 w-3 text-accent-text" /> Anteprima messaggio sul telefono
                </div>
                <div className="rounded-xl border border-line bg-surface p-3 font-sans leading-relaxed">
                  <div className="font-bold text-fg">
                    🔴 ProxPulse: Disco guasto (SMART FAILED): /dev/sdb · Milano
                  </div>
                  <div className="mt-1 text-muted">
                    CRITICO · Milano · Cluster produzione (nodo pve01) — Seagate Exos 16TB S/N ZR5A1B2D.
                    {form.rules.resolved && ' Riceverai conferma verde appena risolto.'}
                  </div>
                </div>
              </div>
            </div>
          </Card>

          <WeeklyDigestCard
            digest={digest}
            onChange={setDigest}
            hasActiveChannel={['telegram', 'email', 'webhook'].some((ch) => data.settings?.[ch]?.enabled)}
          />

          <RecurringMaintenanceCard schedules={schedules} onChange={reload} />

          <div id="ch-heartbeat" className="min-w-0 scroll-mt-20 xl:col-span-2">
            <HeartbeatCard
              value={form.heartbeat}
              status={beat}
              onChange={(heartbeat) => setForm({ ...form, heartbeat })}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <button className="btn-primary" disabled={save?.loading}>
            <BellRing className="h-4 w-4" /> Salva impostazioni
          </button>
          <ActionResult inline result={save?.loading ? null : save} />
        </div>
      </form>

      <ThresholdsCard />

      <Card>
        <CardHeader
          icon={History}
          title="Registro invii notifiche"
          subtitle="Esito in tempo reale di tutte le notifiche e prove inviate, con eventuali errori e retry"
        />
        <Deliveries items={deliveries} />
      </Card>
    </div>
  );
}
