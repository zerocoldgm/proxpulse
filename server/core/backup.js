import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { exportServers, replaceServers, listServers } from './servers.js';
import { exportSettings, saveSettings, validateImportedSettings } from '../notify/settings.js';
import { copyOffsite, emailReady, exportOffsite, saveOffsite, validateImportedOffsite } from './offsite.js';
import { setSystemIssue } from './system-issues.js';
import { forget, pollAll } from './poller.js';
import { forgetServerReports } from '../agent/reports.js';
import { passwordProblems } from '../security/password.js';
import { log } from '../lib/log.js';

/**
 * Backup e ripristino.
 *
 * Il backup contiene le sedi con i loro token (agent e API), notifiche, copia esterna e le impostazioni del file .env
 * che servono per ripartire su un altro server: password di accesso (hash), dominio, notifiche,
 * soglie. Ripristinandolo, gli agent delle sedi continuano a funzionare senza toccare i nodi.
 *
 * Il file è cifrato con AES-256-GCM; la chiave deriva dalla passphrase con scrypt.
 * Non contiene l'ultimo stato ricevuto dagli agent: arriva di nuovo entro un minuto.
 */
const scrypt = promisify(crypto.scrypt);
const FORMAT = 'proxpulse-backup';
const VERSION = 1;
const AAD = Buffer.from(`${FORMAT}:${VERSION}`);
const KDF = { name: 'scrypt', N: 2 ** 17, r: 8, p: 1 };
const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** Variabili di .env salvate nel backup (mai APP_SECRET: i segreti vengono ricifrati). */
export const ENV_KEYS = [
  'DOMAIN',
  'ADMIN_PASSWORD_HASH',
  'POLL_INTERVAL',
  'SESSION_HOURS',
  'SESSION_IDLE_MINUTES',
  'STORAGE_WARN_PCT',
  'STORAGE_CRIT_PCT',
  'WEAROUT_WARN_PCT',
  'WEAROUT_CRIT_PCT',
  'FAILED_TASK_HOURS',
  'AGENT_STALE_MIN',
  'GUEST_BACKUP_WARN_HOURS',
  'GUEST_BACKUP_CRIT_HOURS',
  'FORECAST_DAYS',
  'BACKUP_KEEP',
];
const ENV_VALUE_RE = /^[^\s"'`$\\]{1,500}$/;

export class BackupError extends Error {}

export function passphraseProblems(passphrase) {
  return typeof passphrase === 'string' ? passwordProblems(passphrase, 16) : ['una passphrase'];
}

const deriveKey = (passphrase, salt, { N, r, p }) =>
  scrypt(passphrase.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 256 * N * r });

function envForBackup(env = process.env) {
  const out = {};
  for (const k of ENV_KEYS) if (env[k] && ENV_VALUE_RE.test(env[k])) out[k] = env[k];
  return out;
}

/** Crea il contenuto del file di backup (testo JSON con i dati cifrati). */
export async function createBackup(passphrase, { env = process.env, now = new Date() } = {}) {
  const problems = passphraseProblems(passphrase);
  if (problems.length) throw new BackupError(`Passphrase troppo debole: servono ${problems.join(', ')}`);
  const payload = {
    createdAt: now.toISOString(),
    servers: exportServers(),
    notifications: exportSettings(),
    offsite: exportOffsite(),
    env: envForBackup(env),
  };
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = await deriveKey(passphrase, salt, KDF);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(AAD);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const file = {
    format: FORMAT,
    version: VERSION,
    createdAt: payload.createdAt,
    servers: payload.servers.length,
    kdf: { ...KDF, salt: salt.toString('base64') },
    cipher: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
  return `${JSON.stringify(file, null, 1)}\n`;
}

/** Decifra e controlla un file di backup. Passphrase errata o file alterato => BackupError. */
export async function openBackup(text, passphrase) {
  if (typeof text !== 'string' || text.length > MAX_FILE_BYTES)
    throw new BackupError('File di backup non valido');
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new BackupError('Il file non è un backup di ProxPulse');
  }
  if (file?.format !== FORMAT) throw new BackupError('Il file non è un backup di ProxPulse');
  if (file.version !== VERSION) throw new BackupError(`Versione del backup non supportata (${file.version})`);
  const { kdf } = file;
  if (
    kdf?.name !== 'scrypt' ||
    ![kdf.N, kdf.r, kdf.p].every(Number.isInteger) ||
    kdf.N > 2 ** 20 ||
    kdf.r > 16 ||
    kdf.p > 4
  )
    throw new BackupError('Parametri di cifratura del backup non validi');
  if (typeof passphrase !== 'string' || !passphrase)
    throw new BackupError('Inserisci la passphrase del backup');

  let payload;
  try {
    const key = await deriveKey(passphrase, Buffer.from(kdf.salt, 'base64'), kdf);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(file.iv, 'base64'));
    decipher.setAAD(AAD);
    decipher.setAuthTag(Buffer.from(file.tag, 'base64'));
    const plain = Buffer.concat([decipher.update(Buffer.from(file.data, 'base64')), decipher.final()]);
    payload = JSON.parse(plain.toString('utf8'));
  } catch {
    throw new BackupError('Passphrase errata oppure file di backup danneggiato');
  }
  if (!Array.isArray(payload?.servers)) throw new BackupError('Backup senza elenco delle sedi');
  const env = {};
  for (const k of ENV_KEYS) {
    const v = payload.env?.[k];
    if (typeof v === 'string' && ENV_VALUE_RE.test(v)) env[k] = v;
  }
  return {
    createdAt: payload.createdAt,
    servers: payload.servers,
    notifications: payload.notifications,
    offsite: payload.offsite,
    env,
  };
}

/** Applica sedi, notifiche e copia esterna del backup. Tutto viene controllato prima di cambiare qualcosa. */
export function applyBackup(backup) {
  try {
    const notifications = backup.notifications ? validateImportedSettings(backup.notifications) : null;
    const offsite = backup.offsite
      ? validateImportedOffsite(backup.offsite, { emailConfigured: emailReady(notifications?.email || {}) })
      : null;
    const count = replaceServers(backup.servers);
    if (notifications) saveSettings(notifications);
    if (offsite) saveOffsite(offsite);
    return count;
  } catch (err) {
    throw new BackupError(`Backup non valido: ${err.message}`, { cause: err });
  }
}

/** Ripristino dal pannello: applica il backup e ricomincia i controlli. */
export function restoreServers(backup) {
  const before = listServers().map((s) => s.id);
  const count = applyBackup(backup);
  const after = new Set(backup.servers.map((s) => s.id));
  for (const id of before) {
    forget(id);
    if (!after.has(id)) forgetServerReports(id);
  }
  pollAll();
  return count;
}

/* ---------------- Backup automatici ---------------- */

const FILE_RE = /^proxpulse-\d{4}-\d{2}-\d{2}-\d{4}\.ppbak$/;
const DAY = 24 * 60 * 60 * 1000;
export const backupDir = () => path.join(config.dataDir, 'backups');

export function backupFileName(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `proxpulse-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.ppbak`;
}

export function listBackupFiles() {
  let names;
  try {
    names = fs.readdirSync(backupDir());
  } catch {
    return [];
  }
  return names
    .filter((n) => FILE_RE.test(n))
    .map((name) => {
      const st = fs.statSync(path.join(backupDir(), name));
      return { name, size: st.size, createdAt: st.mtime.toISOString() };
    })
    .sort((a, b) => b.name.localeCompare(a.name)); // il nome contiene data e ora
}

/** Percorso di un backup automatico, solo se il nome è valido ed esiste. */
export function backupFilePath(name) {
  if (!FILE_RE.test(name || '')) return null;
  const file = path.join(backupDir(), name);
  return fs.existsSync(file) ? file : null;
}

/**
 * Crea un backup in data/backups, tiene gli ultimi BACKUP_KEEP e lo copia sulle destinazioni esterne.
 * Se non riesce lo segnala tra gli avvisi. `force` manda anche l'email non ancora prevista.
 */
export async function runAutoBackup({ now = new Date(), force = false } = {}) {
  if (!listServers().length) return null;
  let name;
  let content;
  try {
    fs.mkdirSync(backupDir(), { recursive: true, mode: 0o700 });
    name = backupFileName(now);
    content = await createBackup(config.backup.passphrase, { now });
    const tmp = path.join(backupDir(), `.${name}.tmp`);
    fs.writeFileSync(tmp, content, { mode: 0o600 });
    fs.renameSync(tmp, path.join(backupDir(), name));
    for (const old of listBackupFiles().slice(config.backup.keep))
      fs.rmSync(path.join(backupDir(), old.name));
  } catch (err) {
    setSystemIssue('auto-backup', {
      severity: 'critical',
      message: `Backup automatico non riuscito: ${err.message}`,
    });
    throw err;
  }
  setSystemIssue('auto-backup', null);
  log.info(`Backup automatico creato: ${name}`);
  const offsite = await copyOffsite({ name, content, now, force, isBackupFile: (n) => FILE_RE.test(n) });
  return { name, offsite };
}

export function autoBackupStatus() {
  const problems = config.backup.passphrase ? passphraseProblems(config.backup.passphrase) : [];
  return {
    enabled: Boolean(config.backup.passphrase) && !problems.length,
    problems,
    keep: config.backup.keep,
  };
}

/** Un backup al giorno (controllo ogni ora). Restituisce la funzione di arresto. */
export function startAutoBackup() {
  const status = autoBackupStatus();
  if (!config.backup.passphrase) {
    log.info('Backup automatici disattivati (BACKUP_PASSPHRASE non impostata)');
    return () => {};
  }
  if (!status.enabled) {
    log.warn(
      `Backup automatici disattivati: BACKUP_PASSPHRASE troppo debole (servono ${status.problems.join(', ')})`,
    );
    return () => {};
  }
  const tick = () => {
    const last = listBackupFiles()[0];
    if (last && Date.now() - new Date(last.createdAt).getTime() < DAY) return;
    runAutoBackup().catch((err) => log.error('[backup]', err.message));
  };
  const first = setTimeout(tick, 60 * 1000);
  const timer = setInterval(tick, 60 * 60 * 1000);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
