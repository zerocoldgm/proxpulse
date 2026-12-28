import { log } from '../lib/log.js';

/**
 * Copia esterna dei backup automatici: se la VPS si perde, i backup non si perdono con lei.
 *
 *   webdav  ogni backup viene caricato su una cartella WebDAV (Hetzner Storage Box, Nextcloud, NAS)
 *           e vengono tenute le ultime N copie
 *   email   il backup arriva in allegato, ogni giorno o ogni settimana, con il canale Email
 *           configurato nella pagina Notifiche
 *
 * I file sono già cifrati con BACKUP_PASSPHRASE: chi li legge senza passphrase non ricava nulla.
 * Impostazioni in data/offsite.json (password WebDAV cifrata), esito degli invii in settings.json.
 */
const STATE_KEY = 'offsiteState';
const TIMEOUT_MS = 60000;
const DAY = 24 * 60 * 60 * 1000;
const DESTINATIONS = ['webdav', 'email'];
export const DEST_LABEL = { webdav: 'WebDAV', email: 'Email' };

const DEFAULTS = {
  webdav: { enabled: false, url: '', user: '', keep: 30 },
  email: { enabled: false, everyDays: 7 },
};

const str = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function isValidWebdavUrl(raw) {
  if (!raw || raw.length > 500) return false;
  try {
    const u = new URL(raw);
    return (
      u.protocol === 'https:' && Boolean(u.hostname) && !u.username && !u.password && !u.search && !u.hash
    );
  } catch {
    return false;
  }
}

/** Legge al massimo `limit` byte di testo da una Response HTTP esterna (protegge da risposte enormi). */
async function readBoundedText(res, limit = 1024 * 1024) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        throw new Error('Risposta WebDAV troppo grande');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Email configurata nella pagina Notifiche (serve per spedire i backup in allegato). */
export const emailReady = (email) => Boolean(email.host && email.from && email.to);

/**
 * Valida le impostazioni dal pannello. Password vuota = resta quella salvata, `clearSecret` la cancella.
 */
export function validateOffsite(input, current, { emailConfigured }) {
  const src = input && typeof input === 'object' ? input : {};
  const w = src.webdav && typeof src.webdav === 'object' ? src.webdav : current.webdav;
  const e = src.email && typeof src.email === 'object' ? src.email : current.email;
  const errors = [];
  const webdav = {
    enabled: Boolean(w.enabled),
    url: str(w.url, 500),
    user: str(w.user, 200),
    keep: Number(w.keep ?? 30),
    password: str(w.password, 500) || (w.clearSecret ? '' : current.webdav.password),
  };
  if (webdav.url && !webdav.url.endsWith('/')) webdav.url += '/';
  if (webdav.enabled) {
    if (!isValidWebdavUrl(webdav.url))
      errors.push('WebDAV: indirizzo non valido (deve iniziare con https:// senza query o credenziali)');
    if (!webdav.user || !webdav.password) errors.push('WebDAV: inserisci utente e password');
  }
  if (!Number.isInteger(webdav.keep) || webdav.keep < 1 || webdav.keep > 365)
    errors.push('WebDAV: copie da conservare tra 1 e 365');
  const email = { enabled: Boolean(e.enabled), everyDays: Number(e.everyDays) === 1 ? 1 : 7 };
  if (email.enabled && !emailConfigured)
    errors.push('Email: configura prima il canale Email nella pagina Notifiche');
  return { errors, value: { webdav, email } };
}

/* ---------------- Backup di ProxPulse ---------------- */

/** Valida le impostazioni arrivate da un backup (non le salva). */
export function validateImportedOffsite(input, { emailConfigured }) {
  const empty = { webdav: { ...DEFAULTS.webdav, password: '' }, email: { ...DEFAULTS.email } };
  const { errors, value } = validateOffsite(input, empty, { emailConfigured });
  if (errors.length) throw new Error(`copia esterna: ${errors.join(', ')}`);
  return value;
}

/* ---------------- WebDAV ---------------- */

async function dav(cfg, method, name = '', { body, headers = {} } = {}) {
  const url = new URL(encodeURIComponent(name), cfg.url);
  let res;
  try {
    res = await fetch(url, {
      method,
      body,
      headers: {
        Authorization: `Basic ${Buffer.from(`${cfg.user}:${cfg.password}`).toString('base64')}`,
        'User-Agent': 'ProxPulse',
        ...headers,
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const why = err.name === 'TimeoutError' ? 'nessuna risposta' : err.cause?.code || err.message;
    throw new Error(`${url.host} non raggiungibile (${why})`, { cause: err });
  }
  if (res.status === 401) throw new Error('WebDAV: utente o password errati');
  if (res.status === 403)
    throw new Error('WebDAV: accesso negato (sulla Storage Box Hetzner va attivato il supporto WebDAV)');
  return res;
}

async function upload(cfg, name, content) {
  const put = () =>
    dav(cfg, 'PUT', name, { body: content, headers: { 'Content-Type': 'application/octet-stream' } });
  let res = await put();
  if (res.status === 404 || res.status === 409) {
    // la cartella non esiste ancora: la crea (un livello) e riprova
    await dav(cfg, 'MKCOL');
    res = await put();
  }
  if (!res.ok) throw new Error(`WebDAV: caricamento non riuscito (HTTP ${res.status})`);
}

/** Nomi dei file nella cartella WebDAV (PROPFIND con profondità 1). */
async function list(cfg) {
  const res = await dav(cfg, 'PROPFIND', '', { headers: { Depth: '1' } });
  if (res.status !== 207 && !res.ok)
    throw new Error(`WebDAV: elenco dei file non riuscito (HTTP ${res.status})`);
  const xml = await readBoundedText(res);
  const names = [];
  for (const m of xml.matchAll(/<(?:[\w-]+:)?href>([^<]+)<\/(?:[\w-]+:)?href>/gi)) {
    try {
      names.push(decodeURIComponent(m[1].replace(/\/+$/, '').split('/').pop()));
    } catch {
      /* href non decodificabile: ignorato */
    }
  }
  return names;
}

/** Tiene solo le ultime `keep` copie dei backup di ProxPulse; gli altri file non vengono toccati. */
async function prune(cfg, isBackupFile) {
  const backups = (await list(cfg)).filter(isBackupFile).sort().reverse();
  for (const old of backups.slice(cfg.keep)) {
    const res = await dav(cfg, 'DELETE', old);
    if (!res.ok && res.status !== 404)
      log.warn(`[copia esterna] WebDAV: ${old} non eliminato (HTTP ${res.status})`);
  }
}

/** Prova del collegamento: scrive e cancella un piccolo file. */
export async function testWebdav(cfg) {
  const name = 'proxpulse-prova.txt';
  await upload(cfg, name, 'Prova di scrittura di ProxPulse: questo file si può cancellare.\n');
  await dav(cfg, 'DELETE', name);
}

/* ---------------- Email ---------------- */

const fmtDate = (d) => d.toLocaleDateString('it-IT', { timeZone: 'Europe/Rome' });

/** Impostazioni (offsite.json) e invio delle copie esterne. */
export function createOffsite({ store, crypto, settings, systemIssues, notifySettings, channels }) {
  const { encrypt, decrypt } = crypto;
  const doc = store.document({ file: 'offsite.json', initial: () => ({}) });
  const load = () => doc.get();

  /* ---------------- Impostazioni ---------------- */

  /** Impostazioni complete, con la password WebDAV in chiaro: solo per l'invio. */
  function getOffsite() {
    const raw = load();
    const webdav = { ...DEFAULTS.webdav, ...raw.webdav };
    webdav.password = webdav.passwordEnc ? decrypt(webdav.passwordEnc) : '';
    delete webdav.passwordEnc;
    return { webdav, email: { ...DEFAULTS.email, ...raw.email } };
  }

  /** Versione per il browser: niente password (e zero decifratura su ogni GET), solo se è impostata. */
  function getPublicOffsite() {
    const raw = load();
    const webdav = { ...DEFAULTS.webdav, ...raw.webdav };
    const hasSecret = Boolean(webdav.passwordEnc);
    delete webdav.passwordEnc;
    delete webdav.password;
    return {
      webdav: { ...webdav, hasSecret },
      email: { ...DEFAULTS.email, ...raw.email },
      state: settings.get(STATE_KEY) || {},
    };
  }

  /** Email configurata nella pagina Notifiche (serve per spedire i backup in allegato). */
  const isEmailReady = () => emailReady(notifySettings.getSettings().email);

  /** Valida le impostazioni dal pannello rispetto a quelle salvate. */
  const validate = (input) => validateOffsite(input, getOffsite(), { emailConfigured: isEmailReady() });

  const exportOffsite = () => getOffsite();

  function saveOffsite(value) {
    const next = structuredClone(value);
    if (next.webdav.password) next.webdav.passwordEnc = encrypt(next.webdav.password);
    delete next.webdav.password;
    doc.set(next);
  }

  async function mail(name, content, now) {
    const email = notifySettings.getSettings().email;
    if (!emailReady(email)) throw new Error('canale Email non configurato nella pagina Notifiche');
    await channels.sendEmail(email, {
      subject: `💾 ProxPulse: backup del ${fmtDate(now)}`,
      text: [
        `In allegato il backup di ProxPulse (${name}).`,
        '',
        'Contiene le sedi con i loro collegamenti e le impostazioni. È cifrato con la passphrase dei backup',
        '(BACKUP_PASSPHRASE): senza di essa non si può aprire.',
        '',
        'Per ripristinarlo su un server nuovo: bash deploy/install-vps.sh --restore <file>',
        'oppure dal pannello, pagina Backup → Ripristina. Le sedi restano collegate senza toccare i nodi.',
      ].join('\n'),
      attachments: [{ filename: name, content, contentType: 'application/octet-stream' }],
    });
  }

  /* ---------------- Copia ---------------- */

  function remember(dest, at, err, name) {
    const state = { ...(settings.get(STATE_KEY) || {}) };
    const prev = state[dest] || {};
    state[dest] = err
      ? { ...prev, lastErrorAt: at, lastError: err.message }
      : { lastOkAt: at, lastFile: name, lastError: null };
    settings.set(STATE_KEY, state);
    systemIssues.setSystemIssue(
      `offsite-${dest}`,
      err
        ? {
            message: `Copia esterna del backup (${DEST_LABEL[dest]}) non riuscita: ${err.message.replace(/^WebDAV: /, '')}`,
          }
        : null,
    );
  }

  function emailDue(cfg, now) {
    const last = settings.get(STATE_KEY)?.email?.lastOkAt;
    // un'ora di margine: i backup automatici non partono sempre alla stessa ora
    return !last || now.getTime() - new Date(last).getTime() >= cfg.everyDays * DAY - 60 * 60 * 1000;
  }

  /**
   * Copia un backup appena creato sulle destinazioni attive.
   * `force` manda anche l'email se non è ancora il giorno previsto (pulsante "Esegui ora").
   * Non lancia errori: l'esito va nello stato e, se fallisce, tra gli avvisi.
   */
  async function copyOffsite({ name, content, isBackupFile, now = new Date(), force = false }) {
    const cfg = getOffsite();
    const results = {};
    const run = async (dest, fn) => {
      const at = new Date().toISOString();
      try {
        await fn();
        remember(dest, at, null, name);
        results[dest] = { ok: true };
        log.info(`[copia esterna] ${DEST_LABEL[dest]}: ${name} copiato`);
      } catch (err) {
        remember(dest, at, err);
        results[dest] = { ok: false, error: err.message };
        log.warn(`[copia esterna] ${DEST_LABEL[dest]}: ${err.message}`);
      }
    };
    if (cfg.webdav.enabled)
      await run('webdav', async () => {
        await upload(cfg.webdav, name, content);
        await prune(cfg.webdav, isBackupFile);
      });
    if (cfg.email.enabled && (force || emailDue(cfg.email, now)))
      await run('email', () => mail(name, content, now));
    return results;
  }

  /** Destinazioni disattivate: i loro vecchi errori non devono restare tra gli avvisi. */
  function clearDisabledIssues(value = getOffsite()) {
    for (const dest of DESTINATIONS)
      if (!value[dest].enabled) systemIssues.setSystemIssue(`offsite-${dest}`, null);
  }

  return {
    getOffsite,
    getPublicOffsite,
    isEmailReady,
    validate,
    exportOffsite,
    saveOffsite,
    copyOffsite,
    clearDisabledIssues,
  };
}
