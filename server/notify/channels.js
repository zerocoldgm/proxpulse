import nodemailer from 'nodemailer';
import { splitRecipients } from './settings.js';

/**
 * Canali di invio. Ognuno riceve la sua configurazione e il messaggio già pronto
 * ({ subject, text, events }) e lancia un errore leggibile se l'invio non riesce.
 */
const TIMEOUT_MS = 20000;
const MAX_JSON_BYTES = 1024 * 1024;
const TELEGRAM_API = 'https://api.telegram.org';

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return 'destinazione';
  }
}

async function readBoundedJson(res) {
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_JSON_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

async function postJson(url, body, { parseJson = true } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'ProxPulse' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const why = err.name === 'TimeoutError' ? 'nessuna risposta' : err.cause?.code || err.message;
    throw new Error(`${hostOf(url)} non raggiungibile (${why})`, { cause: err });
  }
  if (!parseJson) {
    await res.body?.cancel().catch(() => {});
    return { res, data: null };
  }
  const data = await readBoundedJson(res);
  return { res, data };
}

export async function sendEmail(cfg, msg) {
  const transport = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.security === 'tls',
    requireTLS: cfg.security === 'starttls',
    ignoreTLS: cfg.security === 'none',
    auth: cfg.user ? { user: cfg.user, pass: cfg.password } : undefined,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
  try {
    await transport.sendMail({
      from: cfg.from,
      to: splitRecipients(cfg.to),
      subject: msg.subject,
      text: msg.text,
      attachments: msg.attachments,
    });
  } catch (err) {
    throw new Error(humanizeSmtp(err), { cause: err });
  } finally {
    transport.close();
  }
}

function humanizeSmtp(err) {
  if (err.code === 'EAUTH') return 'Il server di posta ha rifiutato utente o password';
  if (err.code === 'ESOCKET' && /certificate/i.test(err.message))
    return `Certificato TLS non valido: ${err.message}`;
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS'].includes(err.code))
    return `Server di posta non raggiungibile (${err.message})`;
  return err.message;
}

const TELEGRAM_MAX = 4000;

export async function sendWebhook(cfg, msg) {
  const isDiscord = /discord(?:app)?\.com\/api\/webhooks\//i.test(cfg.url);
  const payload = isDiscord
    ? { content: `**${msg.subject}**\n${msg.text}`.slice(0, 1950) }
    : {
        source: 'proxpulse',
        subject: msg.subject,
        text: msg.text,
        events: msg.events,
      };
  const { res } = await postJson(cfg.url, payload, { parseJson: false });
  if (!res.ok) throw new Error(`Webhook: risposta HTTP ${res.status}`);
}

/**
 * Canali di invio: { email, telegram, webhook } più la ricerca delle chat Telegram.
 * `telegramApi` cambia solo nei test, per puntare a un server finto.
 */
export function createChannels({ telegramApi = TELEGRAM_API } = {}) {
  async function sendTelegram(cfg, msg) {
    const text = `${msg.subject}\n\n${msg.text}`;
    const { res, data } = await postJson(`${telegramApi}/bot${cfg.token}/sendMessage`, {
      chat_id: cfg.chatId,
      text: text.length > TELEGRAM_MAX ? `${text.slice(0, TELEGRAM_MAX)}\n…` : text,
      disable_web_page_preview: true,
    });
    if (!res.ok || !data?.ok) {
      if (res.status === 401) throw new Error('Telegram: token del bot non valido');
      if (res.status === 400 && /chat not found/i.test(data?.description))
        throw new Error('Telegram: chat non trovata. Scrivi prima un messaggio al bot, poi riprova');
      throw new Error(`Telegram: ${data?.description || `errore HTTP ${res.status}`}`);
    }
  }

  /**
   * Chat che hanno scritto di recente al bot: servono per trovare il chat ID senza strumenti esterni.
   */
  async function telegramChats(token) {
    const { res, data } = await postJson(`${telegramApi}/bot${token}/getUpdates`, { limit: 50 });
    if (res.status === 401) throw new Error('Token del bot non valido');
    if (!res.ok || !data?.ok)
      throw new Error(`Telegram: ${data?.description || `errore HTTP ${res.status}`}`);
    const chats = new Map();
    for (const u of data.result || []) {
      const chat = (u.message || u.channel_post || u.my_chat_member)?.chat;
      if (chat?.id === undefined) continue;
      const name =
        chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || '';
      chats.set(String(chat.id), { id: String(chat.id), name, type: chat.type });
    }
    return [...chats.values()];
  }

  return {
    senders: { email: sendEmail, telegram: sendTelegram, webhook: sendWebhook },
    sendEmail,
    telegramChats,
  };
}
