import { getSettings, CHANNELS } from './settings.js';
import { SENDERS } from './channels.js';
import { buildMessage } from './message.js';
import { log } from '../lib/log.js';

/**
 * Invio delle notifiche: applica le regole (avvisi, risolti), costruisce un unico messaggio
 * per gruppo di eventi e lo manda a ogni canale attivo. Se un canale non risponde
 * riprova dopo 30 secondi e dopo 2 minuti; ogni tentativo finisce nel registro degli invii.
 */
const RETRY_MS = [30 * 1000, 2 * 60 * 1000];
const LOG_MAX = 50;
const deliveries = [];
let retryDelays = RETRY_MS;

export const CHANNEL_LABEL = { email: 'Email', telegram: 'Telegram', webhook: 'Webhook' };

function record(entry) {
  deliveries.unshift({ at: new Date().toISOString(), ...entry });
  deliveries.length = Math.min(deliveries.length, LOG_MAX);
}

/** Eventi da notificare secondo le regole scelte nel pannello (mai quelli delle sedi in manutenzione). */
export function selectEvents(events, rules) {
  return events.filter(
    (e) =>
      !e.muted && (e.severity !== 'warning' || rules.warnings) && (e.kind !== 'resolved' || rules.resolved),
  );
}

function deliver(channel, cfg, msg, attempt = 0) {
  return SENDERS[channel](cfg, msg).then(
    () => record({ channel, ok: true, subject: msg.subject, attempt: attempt + 1 }),
    (err) => {
      const retryIn = retryDelays[attempt];
      record({ channel, ok: false, subject: msg.subject, attempt: attempt + 1, error: err.message, retryIn });
      log.warn(`[notifiche] ${CHANNEL_LABEL[channel]}: invio fallito (${err.message})`);
      if (retryIn !== undefined) setTimeout(() => deliver(channel, cfg, msg, attempt + 1), retryIn).unref();
    },
  );
}

export async function notify(events) {
  if (!events.length) return;
  const settings = getSettings();
  const selected = selectEvents(events, settings.rules);
  const channels = CHANNELS.filter((ch) => settings[ch].enabled);
  if (!selected.length || !channels.length) return;
  const msg = buildMessage(selected);
  await Promise.all(channels.map((ch) => deliver(ch, settings[ch], msg)));
}

/** Messaggio di prova su un canale, con la configurazione indicata. Lancia l'errore se fallisce. */
export async function sendTest(channel, cfg) {
  const msg = {
    subject: '✅ ProxPulse: notifica di prova',
    text: `Se leggi questo messaggio, le notifiche via ${CHANNEL_LABEL[channel]} funzionano.\nRiceverai un avviso quando una sede va offline, un disco si guasta o un RAID si degrada.`,
    events: [],
  };
  try {
    await SENDERS[channel](cfg, msg);
    record({ channel, ok: true, subject: msg.subject, attempt: 1, test: true });
  } catch (err) {
    record({ channel, ok: false, subject: msg.subject, attempt: 1, test: true, error: err.message });
    throw err;
  }
}

export const getDeliveries = () => deliveries;

/** Solo per i test. */
export function _setRetryDelaysForTests(delays) {
  retryDelays = delays;
  deliveries.length = 0;
}
