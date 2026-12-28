import { Router } from 'express';
import { CHANNELS, TELEGRAM_TOKEN_RE } from '../notify/settings.js';

export function notificationRoutes({ notifySettings, notifier, channels, heartbeat, digest, maintenance }) {
  const r = Router();
  const { getPublicSettings, getSettings, saveSettings, validate: validateSettings } = notifySettings;
  const { heartbeatStatus, testBeat } = heartbeat;

  r.get('/notifications', (_req, res) => {
    res.json({
      settings: getPublicSettings(),
      deliveries: notifier.getDeliveries(),
      heartbeat: heartbeatStatus(),
      schedules: maintenance?.listSchedules?.() || [],
    });
  });

  r.put('/notifications', (req, res) => {
    const { errors, value } = validateSettings(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });
    saveSettings(value);
    res.json({ settings: getPublicSettings() });
  });

  /** Prova un canale con i dati del form (non ancora salvati); i segreti vuoti usano quelli salvati solo a parità di destinazione. */
  r.post('/notifications/test', async (req, res) => {
    const channel = req.body?.channel;
    if (!CHANNELS.includes(channel)) return res.status(400).json({ error: 'Canale sconosciuto' });
    const incoming = req.body?.config && typeof req.body.config === 'object' ? req.body.config : {};
    if (channel === 'email' && !String(incoming.password || '').trim()) {
      const saved = getSettings().email;
      if (saved.password) {
        const sameTarget =
          String(incoming.host || '').trim() === saved.host &&
          Number(incoming.port || 587) === Number(saved.port) &&
          String(incoming.user || '').trim() === saved.user &&
          String(incoming.security || 'starttls') === saved.security;
        if (!sameTarget) {
          return res.status(400).json({
            error: 'Inserisci la password SMTP per provare un server, porta, sicurezza o utente diverso',
          });
        }
      }
    }
    const { errors, value } = validateSettings({ [channel]: { ...incoming, enabled: true } });
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });
    try {
      await notifier.sendTest(channel, value[channel]);
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  /** Invia subito un riepilogo esecutivo settimanale sui canali attivi (verifica formato e consegna). */
  r.post('/notifications/digest/test', async (_req, res) => {
    if (!digest) return res.status(400).json({ error: 'Servizio digest non disponibile' });
    try {
      const result = await digest.sendNow();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  /** Prova il controllo esterno con l'indirizzo del form. */
  r.post('/notifications/heartbeat/test', async (req, res) => {
    const { errors, value } = validateSettings({ heartbeat: { url: req.body?.url, enabled: true } });
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });
    try {
      await testBeat(value.heartbeat.url);
      res.json({ ok: true, heartbeat: heartbeatStatus() });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  /** Trova il chat ID: elenca le chat che hanno scritto di recente al bot. */
  r.post('/notifications/telegram/chats', async (req, res) => {
    const token = String(req.body?.token || '').trim() || getSettings().telegram.token;
    if (!TELEGRAM_TOKEN_RE.test(token)) return res.status(400).json({ error: 'Inserisci il token del bot' });
    try {
      res.json({ chats: await channels.telegramChats(token) });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  return r;
}
