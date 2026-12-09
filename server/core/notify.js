import { config } from '../config.js';

const ICON = { critical: '🔴', warning: '🟠', offline: '⚫', ok: '🟢', info: 'ℹ️' };

/** Invia notifiche (webhook generico e/o Telegram) quando cambia lo stato di un server o compare un problema. */
export async function notify(events) {
  if (!events.length) return;
  const { webhookUrl, telegramToken, telegramChatId } = config.notify;
  const text = events.map((e) => `${ICON[e.severity] || ''} [${e.server}] ${e.message}`).join('\n');
  const jobs = [];
  if (webhookUrl) {
    jobs.push(
      fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'proxpulse', text, events }),
      }),
    );
  }
  if (telegramToken && telegramChatId) {
    jobs.push(
      fetch(`https://api.telegram.org/bot${telegramToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: telegramChatId, text: `ProxPulse\n${text}` }),
      }),
    );
  }
  const results = await Promise.allSettled(jobs);
  for (const r of results)
    if (r.status === 'rejected') console.error('[notify] invio fallito:', r.reason?.message);
}
