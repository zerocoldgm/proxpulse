import { CHANNELS } from './settings.js';
import { buildMessage } from './message.js';
import { correlateOutageEvents } from '../core/site-outage.js';
import { localClockParts } from '../lib/time.js';
import { log } from '../lib/log.js';

/**
 * Invio delle notifiche: applica le regole (avvisi, risolti), costruisce un unico messaggio
 * per gruppo di eventi e lo manda a ogni canale attivo. Se un canale non risponde
 * riprova dopo 30 secondi e dopo 2 minuti; ogni tentativo finisce nel registro degli invii.
 */
const RETRY_MS = [30 * 1000, 2 * 60 * 1000];
const LOG_MAX = 50;

export const CHANNEL_LABEL = { email: 'Email', telegram: 'Telegram', webhook: 'Webhook' };

const parseMinutes = (hhmm) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Verifica se l'ora corrente (fuso APP_TIMEZONE) ricade nella fascia silenziosa notturna (gestisce anche lo scavalco della mezzanotte). */
export function isInQuietHours(quietHours, now = new Date()) {
  if (!quietHours?.enabled) return false;
  const start = parseMinutes(quietHours.from);
  const end = parseMinutes(quietHours.to);
  if (start === null || end === null || start === end) return false;
  const cur = localClockParts(now).totalMinutes;
  return start < end ? cur >= start && cur < end : cur >= start || cur < end;
}

/** Eventi da notificare secondo le regole scelte nel pannello (mai quelli delle sedi in manutenzione o esclusi per tag/sede). */
export function selectEvents(events, rules, now = new Date()) {
  const quiet = isInQuietHours(rules?.quietHours, now);
  const allowCritical = rules?.quietHours?.allowCritical !== false;
  const mutedTags = new Set(
    (rules?.mutedTags || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean),
  );
  const mutedSites = new Set(
    (rules?.mutedSites || []).map((s) => String(s).trim().toLowerCase()).filter(Boolean),
  );
  return events.filter((e) => {
    if (e.muted) return false;
    if (mutedSites.size && e.site && mutedSites.has(String(e.site).trim().toLowerCase())) return false;
    if (mutedTags.size && Array.isArray(e.tags) && e.tags.some((t) => mutedTags.has(String(t).toLowerCase())))
      return false;
    if (e.severity === 'warning' && !rules.warnings) return false;
    if (e.kind === 'resolved' && !rules.resolved) return false;
    if (quiet) {
      const isUrgent = e.kind !== 'resolved' && (e.severity === 'critical' || e.severity === 'offline');
      return allowCritical && isUrgent;
    }
    return true;
  });
}

/**
 * Servizio di invio. `retryDelays` cambia solo nei test; `publicUrl` finisce nel testo come link al pannello.
 */
export function createNotifier({ notifySettings, channels, publicUrl = '', retryDelays = RETRY_MS }) {
  const deliveries = [];

  function record(entry) {
    deliveries.unshift({ at: new Date().toISOString(), ...entry });
    deliveries.length = Math.min(deliveries.length, LOG_MAX);
  }

  function deliver(channel, cfg, msg, attempt = 0) {
    return channels.senders[channel](cfg, msg).then(
      () => record({ channel, ok: true, subject: msg.subject, attempt: attempt + 1 }),
      (err) => {
        const retryIn = retryDelays[attempt];
        record({
          channel,
          ok: false,
          subject: msg.subject,
          attempt: attempt + 1,
          error: err.message,
          retryIn,
        });
        log.warn(`[notifiche] ${CHANNEL_LABEL[channel]}: invio fallito (${err.message})`);
        if (retryIn !== undefined) setTimeout(() => deliver(channel, cfg, msg, attempt + 1), retryIn).unref();
      },
    );
  }

  async function notify(events, { siteOutages = [] } = {}) {
    if (!events.length) return;
    const settings = notifySettings.getSettings();
    const selected = selectEvents(events, settings.rules);
    const active = CHANNELS.filter((ch) => settings[ch].enabled);
    if (!selected.length || !active.length) return;
    const correlated = correlateOutageEvents(selected, { siteOutages });
    const msg = buildMessage(correlated, Date.now(), publicUrl);
    await Promise.all(active.map((ch) => deliver(ch, settings[ch], msg)));
  }

  /** Messaggio di prova su un canale, con la configurazione indicata. Lancia l'errore se fallisce. */
  async function sendTest(channel, cfg) {
    const msg = {
      subject: '✅ ProxPulse: notifica di prova',
      text: `Se leggi questo messaggio, le notifiche via ${CHANNEL_LABEL[channel]} funzionano.\nRiceverai un avviso quando una sede va offline, un disco si guasta o un RAID si degrada.`,
      events: [],
    };
    try {
      await channels.senders[channel](cfg, msg);
      record({ channel, ok: true, subject: msg.subject, attempt: 1, test: true });
    } catch (err) {
      record({ channel, ok: false, subject: msg.subject, attempt: 1, test: true, error: err.message });
      throw err;
    }
  }

  return { notify, sendTest, getDeliveries: () => deliveries };
}
