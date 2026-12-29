/**
 * Impostazioni delle notifiche (data/notifications.json), modificabili dal pannello.
 * Password SMTP e token Telegram sono salvati cifrati e non tornano mai al browser.
 */

const DEFAULTS = {
  email: { enabled: false, host: '', port: 587, security: 'starttls', user: '', from: '', to: '' },
  telegram: { enabled: false, chatId: '' },
  webhook: { enabled: false, url: '' },
  rules: {
    warnings: true,
    resolved: true,
    reminderHours: 24,
    quietHours: { enabled: false, from: '23:00', to: '07:00', allowCritical: true },
    digest: { enabled: false, weekday: 1, time: '08:30' },
    mutedTags: [],
    mutedSites: [],
  },
  heartbeat: { enabled: false, url: '' },
};
const SECRETS = { email: 'password', telegram: 'token' };
const DEFAULTS_WITH_SECRETS = {
  ...DEFAULTS,
  email: { ...DEFAULTS.email, password: '' },
  telegram: { ...DEFAULTS.telegram, token: '' },
};
export const CHANNELS = ['email', 'telegram', 'webhook'];

/* ---------------- Validazione ---------------- */

const EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;
const HOST_RE = /^[A-Za-z0-9.-]{1,253}$/;
export const TELEGRAM_TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/;
const CHAT_RE = /^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/;
const str = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function isValidHttpUrl(raw) {
  if (!raw || raw.length > 500) return false;
  try {
    const u = new URL(raw);
    return (u.protocol === 'https:' || u.protocol === 'http:') && Boolean(u.hostname);
  } catch {
    return false;
  }
}

export const splitRecipients = (to) =>
  String(to || '')
    .split(/[,;\s]+/)
    .filter(Boolean);

function validateEmail(src, errors) {
  const v = {
    enabled: Boolean(src.enabled),
    host: str(src.host),
    port: Number(src.port) || 587,
    security: ['starttls', 'tls', 'none'].includes(src.security) ? src.security : 'starttls',
    user: str(src.user),
    from: str(src.from),
    to: splitRecipients(src.to).join(', '),
  };
  if (!v.enabled) return v;
  if (!HOST_RE.test(v.host)) errors.push('Email: server SMTP non valido');
  if (!Number.isInteger(v.port) || v.port < 1 || v.port > 65535) errors.push('Email: porta non valida');
  if (!EMAIL_RE.test(v.from)) errors.push('Email: mittente non valido');
  const to = splitRecipients(v.to);
  if (!to.length || to.length > 10 || !to.every((a) => EMAIL_RE.test(a)))
    errors.push('Email: indica da 1 a 10 destinatari validi');
  return v;
}

function validateTelegram(src, errors) {
  const v = { enabled: Boolean(src.enabled), chatId: str(src.chatId, 40) };
  if (v.enabled && !CHAT_RE.test(v.chatId)) errors.push('Telegram: chat ID non valido');
  return v;
}

function validateWebhook(src, errors) {
  const v = { enabled: Boolean(src.enabled), url: str(src.url, 500) };
  if (v.enabled && !isValidHttpUrl(v.url)) errors.push('Webhook: indirizzo non valido');
  return v;
}

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function validateRules(src, errors) {
  const qSrc = src.quietHours && typeof src.quietHours === 'object' ? src.quietHours : {};
  const qFrom = str(qSrc.from, 5) || '23:00';
  const qTo = str(qSrc.to, 5) || '07:00';
  const quietHours = {
    enabled: Boolean(qSrc.enabled),
    from: qFrom,
    to: qTo,
    allowCritical: qSrc.allowCritical !== false,
  };
  if (quietHours.enabled && (!HHMM_RE.test(quietHours.from) || !HHMM_RE.test(quietHours.to))) {
    errors.push('Fascia silenziosa: indica orari validi nel formato HH:MM');
  }
  const dSrc = src.digest && typeof src.digest === 'object' ? src.digest : {};
  const dWeekday = Number(dSrc.weekday ?? 1);
  const dTime = str(dSrc.time, 5) || '08:30';
  const digest = {
    enabled: Boolean(dSrc.enabled),
    weekday: Number.isInteger(dWeekday) && dWeekday >= 0 && dWeekday <= 6 ? dWeekday : 1,
    time: dTime,
  };
  if (digest.enabled && !HHMM_RE.test(digest.time)) {
    errors.push('Report settimanale: indica un orario valido nel formato HH:MM');
  }
  const cleanList = (raw, { max = 20, maxLen = 40, tagMode = false } = {}) => {
    const arr = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,;\n]+/) : [];
    const seen = new Set();
    const out = [];
    for (const item of arr) {
      let s = String(item || '')
        .trim()
        .toLowerCase();
      if (tagMode) s = s.replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
      s = s.slice(0, maxLen);
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
      if (out.length >= max) break;
    }
    return out;
  };
  const v = {
    warnings: src.warnings !== false,
    resolved: src.resolved !== false,
    reminderHours: Number(src.reminderHours ?? 24),
    quietHours,
    digest,
    mutedTags: cleanList(src.mutedTags, { max: 16, maxLen: 24, tagMode: true }),
    mutedSites: cleanList(src.mutedSites, { max: 20, maxLen: 60 }),
  };
  if (!Number.isInteger(v.reminderHours) || v.reminderHours < 0 || v.reminderHours > 24 * 30)
    errors.push('Promemoria: ore non valide (0 = mai)');
  return v;
}

function validateHeartbeat(src, errors) {
  const v = { enabled: Boolean(src.enabled), url: str(src.url, 500) };
  if (v.enabled && !isValidHttpUrl(v.url)) errors.push('Controllo esterno: indirizzo non valido');
  return v;
}

const VALIDATORS = { email: validateEmail, telegram: validateTelegram, webhook: validateWebhook };

/**
 * Valida le impostazioni inviate dal pannello. I segreti (password SMTP, token Telegram)
 * vuoti restano quelli salvati; `clear*: true` li cancella.
 */
export function validateSettings(input, current) {
  const src = input && typeof input === 'object' ? input : {};
  const errors = [];
  const out = {};
  for (const ch of CHANNELS) {
    const part = src[ch] && typeof src[ch] === 'object' ? src[ch] : current[ch];
    out[ch] = VALIDATORS[ch](part, errors);
    const secret = SECRETS[ch];
    if (secret) {
      const given = str(part[secret], 500);
      out[ch][secret] = given || (part.clearSecret ? '' : current[ch][secret]);
    }
  }
  const part = (k) => (src[k] && typeof src[k] === 'object' ? src[k] : current[k]);
  out.rules = validateRules(part('rules'), errors);
  out.heartbeat = validateHeartbeat(part('heartbeat'), errors);
  const tg = out.telegram;
  if (tg.token && !TELEGRAM_TOKEN_RE.test(tg.token)) errors.push('Telegram: token del bot non valido');
  if (tg.enabled && !tg.token) errors.push('Telegram: manca il token del bot');
  return { errors, value: out };
}

/* ---------------- Backup ---------------- */

/** Valida le impostazioni arrivate da un backup (non le salva). */
export function validateImportedSettings(input) {
  const { errors, value } = validateSettings(input, structuredClone(DEFAULTS_WITH_SECRETS));
  if (errors.length) throw new Error(`notifiche: ${errors.join(', ')}`);
  return value;
}

/** Impostazioni delle notifiche salvate in notifications.json, segreti cifrati da `crypto`. */
export function createNotifySettings({ store, crypto }) {
  const { encrypt, decrypt } = crypto;
  const doc = store.document({ file: 'notifications.json', initial: () => ({}) });
  const load = () => doc.get();
  const save = (next) => doc.set(next);

  /* ---------------- Lettura e scrittura ---------------- */

  /** Impostazioni complete con i segreti in chiaro: solo per l'invio delle notifiche. */
  function getSettings() {
    const raw = load();
    const out = {};
    for (const ch of [...CHANNELS, 'rules', 'heartbeat']) out[ch] = { ...DEFAULTS[ch], ...raw[ch] };
    out.rules.quietHours = { ...DEFAULTS.rules.quietHours, ...(raw.rules?.quietHours || {}) };
    out.rules.digest = { ...DEFAULTS.rules.digest, ...(raw.rules?.digest || {}) };
    out.rules.mutedTags = Array.isArray(raw.rules?.mutedTags) ? raw.rules.mutedTags : [];
    out.rules.mutedSites = Array.isArray(raw.rules?.mutedSites) ? raw.rules.mutedSites : [];
    for (const [ch, secret] of Object.entries(SECRETS)) {
      const enc = out[ch][`${secret}Enc`];
      delete out[ch][`${secret}Enc`];
      out[ch][secret] = enc ? decrypt(enc) : '';
    }
    return out;
  }

  /** Versione per il browser: al posto dei segreti solo "impostato sì/no" (senza decifrare inutilmente). */
  function getPublicSettings() {
    const raw = load();
    const out = {};
    for (const ch of [...CHANNELS, 'rules', 'heartbeat']) out[ch] = { ...DEFAULTS[ch], ...raw[ch] };
    out.rules.quietHours = { ...DEFAULTS.rules.quietHours, ...(raw.rules?.quietHours || {}) };
    out.rules.digest = { ...DEFAULTS.rules.digest, ...(raw.rules?.digest || {}) };
    out.rules.mutedTags = Array.isArray(raw.rules?.mutedTags) ? raw.rules.mutedTags : [];
    out.rules.mutedSites = Array.isArray(raw.rules?.mutedSites) ? raw.rules.mutedSites : [];
    for (const [ch, secret] of Object.entries(SECRETS)) {
      const hasSecret = Boolean(out[ch][`${secret}Enc`]);
      delete out[ch][`${secret}Enc`];
      delete out[ch][secret];
      out[ch].hasSecret = hasSecret;
    }
    return out;
  }

  function saveSettings(value) {
    const next = structuredClone(value);
    for (const [ch, secret] of Object.entries(SECRETS)) {
      if (next[ch][secret]) next[ch][`${secret}Enc`] = encrypt(next[ch][secret]);
      delete next[ch][secret];
    }
    save(next);
  }

  const reminderHours = () => {
    const raw = load();
    return Number.isInteger(raw.rules?.reminderHours)
      ? raw.rules.reminderHours
      : DEFAULTS.rules.reminderHours;
  };

  /** Valida le impostazioni dal pannello rispetto a quelle salvate. */
  const validate = (input) => validateSettings(input, getSettings());

  return {
    getSettings,
    getPublicSettings,
    saveSettings,
    reminderHours,
    validate,
  };
}
