import { CHANNELS } from './settings.js';
import { buildMessage } from './message.js';
import { log } from '../lib/log.js';

/**
 * Invio delle notifiche: applica le regole (avvisi, risolti), costruisce un unico messaggio
 * per gruppo di eventi e lo manda a ogni canale attivo. Se un canale non risponde
 * riprova dopo 30 secondi e dopo 2 minuti; ogni tentativo finisce nel registro degli invii.
 */
const RETRY_MS = [30 * 1000, 2 * 60 * 1000];
const LOG_MAX = 50;

export const CHANNEL_LABEL = { email: 'Email', telegram: 'Telegram', webhook: 'Webhook' };

/** Eventi da notificare secondo le regole scelte nel pannello (mai quelli delle sedi in manutenzione). */
export function selectEvents(events, rules) {
  return events.filter(
    (e) =>
      !e.muted && (e.severity !== 'warning' || rules.warnings) && (e.kind !== 'resolved' || rules.resolved),
  );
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

  async function notify(events) {
    if (!events.length) return;
    const settings = notifySettings.getSettings();
    const selected = selectEvents(events, settings.rules);
    const active = CHANNELS.filter((ch) => settings[ch].enabled);
    if (!selected.length || !active.length) return;
    const msg = buildMessage(selected, Date.now(), publicUrl);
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
