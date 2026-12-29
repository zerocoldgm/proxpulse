import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { validateImportedSettings } from '../notify/settings.js';
import { emailReady, validateImportedOffsite } from './offsite.js';
import { validateImportedSigning } from './agent-updates.js';
import { passwordProblems } from '../security/password.js';
import { log } from '../lib/log.js';

/**
 * Backup e ripristino.
 *
 * Il backup contiene le sedi con i loro token (agent e API), notifiche, copia esterna, la chiave pubblica con cui
 * si firmano gli aggiornamenti degli agent e le impostazioni del file .env che servono per ripartire su un altro
 * server: password di accesso (hash), dominio, notifiche, soglie. Ripristinandolo, gli agent delle sedi continuano
 * a funzionare senza toccare i nodi.
 *
 * Il file è cifrato con AES-256-GCM; la chiave deriva dalla passphrase con scrypt.
 * Non contiene l'ultimo stato ricevuto dagli agent: arriva di nuovo entro un minuto.
 */
const scrypt = promisify(crypto.scrypt);
const FORMAT = 'proxpulse-backup';
const VERSION = 2;
const SUPPORTED_VERSIONS = new Set([1, 2]);
const aadFor = (ver) => Buffer.from(`${FORMAT}:${ver}`);
const KDF = { name: 'scrypt', N: 2 ** 17, r: 8, p: 1 };
export const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** Variabili di .env salvate nel backup (mai APP_SECRET: i segreti vengono ricifrati). */
export const ENV_KEYS = [
  'DOMAIN',
  'ADMIN_PASSWORD_HASH',
  'ADMIN_ALLOW_IPS',
  'POLL_INTERVAL',
  'SESSION_HOURS',
  'SESSION_IDLE_MINUTES',
  'STORAGE_WARN_PCT',
  'STORAGE_CRIT_PCT',
  'WEAROUT_WARN_PCT',
  'WEAROUT_CRIT_PCT',
  'DISK_TEMP_WARN',
  'DISK_TEMP_CRIT',
  'CERT_WARN_DAYS',
  'CERT_CRIT_DAYS',
  'FAILED_TASK_HOURS',
  'AGENT_STALE_MIN',
  'GUEST_BACKUP_WARN_HOURS',
  'GUEST_BACKUP_CRIT_HOURS',
  'FORECAST_DAYS',
  'BACKUP_KEEP',
  'APP_TIMEZONE',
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

/** Cifra il contenuto di un backup: restituisce il testo del file (JSON con i dati cifrati). */
export async function sealBackup(payload, passphrase) {
  const problems = passphraseProblems(passphrase);
  if (problems.length) throw new BackupError(`Passphrase troppo debole: servono ${problems.join(', ')}`);
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = await deriveKey(passphrase, salt, KDF);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aadFor(VERSION));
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
  if (!SUPPORTED_VERSIONS.has(file.version))
    throw new BackupError(`Versione del backup non supportata (${file.version})`);
  const { kdf } = file;
  // parametri entro limiti noti: un file costruito apposta non può chiedere gigabyte di memoria
  if (
    kdf?.name !== 'scrypt' ||
    !Number.isInteger(Math.log2(kdf.N)) ||
    kdf.N < 2 ** 14 ||
    kdf.N > 2 ** 18 ||
    kdf.r !== 8 ||
    kdf.p !== 1 ||
    typeof kdf.salt !== 'string'
  )
    throw new BackupError('Parametri di cifratura del backup non validi');
  if (typeof passphrase !== 'string' || !passphrase)
    throw new BackupError('Inserisci la passphrase del backup');

  let payload;
  try {
    const ivBuf = Buffer.from(String(file.iv || ''), 'base64');
    const tagBuf = Buffer.from(String(file.tag || ''), 'base64');
    if (ivBuf.length !== 12 || tagBuf.length !== 16) throw new Error('bad gcm params');
    const key = await deriveKey(passphrase, Buffer.from(kdf.salt, 'base64'), kdf);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, ivBuf, { authTagLength: 16 });
    decipher.setAAD(aadFor(file.version));
    decipher.setAuthTag(tagBuf);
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
    version: file.version,
    createdAt: payload.createdAt,
    servers: payload.servers,
    notifications: payload.notifications,
    offsite: payload.offsite,
    agentSigning: payload.agentSigning,
    thresholds: payload.thresholds,
    maintenanceSchedules: payload.maintenanceSchedules,
    env,
  };
}

const FILE_RE = /^proxpulse-\d{4}-\d{2}-\d{2}-\d{4}\.ppbak$/;
const DAY = 24 * 60 * 60 * 1000;
const VERIFY_KEY = 'backupVerification';
export function backupFileName(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `proxpulse-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.ppbak`;
}

/* ---------------- Servizio ---------------- */

/**
 * Backup di questa installazione: creazione, ripristino, backup automatici giornalieri in
 * <cartella dati>/backups con copia esterna. `config` dà la cartella dei dati, la passphrase e quanti tenerne.
 */
export function createBackups({
  config,
  settings = null,
  servers,
  notifySettings,
  offsite,
  agentUpdates,
  thresholds = null,
  maintenance = null,
  systemIssues,
  poller,
  lifecycle,
}) {
  const backupDir = () => path.join(config.dataDir, 'backups');

  /** Crea il contenuto del file di backup v2 con l'intera configurazione operativa. */
  function createBackup(passphrase, { env = process.env, now = new Date() } = {}) {
    return sealBackup(
      {
        createdAt: now.toISOString(),
        servers: servers.exportServers(),
        notifications: notifySettings.getSettings(),
        offsite: offsite.exportOffsite(),
        agentSigning: agentUpdates.exportSigning(),
        thresholds: thresholds ? thresholds.get() : null,
        maintenanceSchedules: maintenance ? maintenance.listSchedules() : null,
        env: envForBackup(env),
      },
      passphrase,
    );
  }

  /**
   * Applica sedi, notifiche, copia esterna, chiave di firma agent, soglie dinamiche e
   * finestre di manutenzione ricorrenti (v1 e v2). Tutto viene controllato prima di cambiare qualcosa.
   */
  function applyBackup(backup) {
    try {
      const notifications = backup.notifications ? validateImportedSettings(backup.notifications) : null;
      const copies = backup.offsite
        ? validateImportedOffsite(backup.offsite, {
            emailConfigured: emailReady(notifications?.email || {}),
          })
        : null;
      const signing = backup.agentSigning ? validateImportedSigning(backup.agentSigning) : null;
      const validThresholds =
        thresholds && backup.thresholds !== undefined && backup.thresholds !== null
          ? thresholds.validate(backup.thresholds)
          : null;
      const validSchedules =
        maintenance && backup.maintenanceSchedules !== undefined && backup.maintenanceSchedules !== null
          ? maintenance.validateSchedules(backup.maintenanceSchedules)
          : null;
      const count = servers.replaceServers(backup.servers);
      if (notifications) notifySettings.saveSettings(notifications);
      if (copies) offsite.saveOffsite(copies);
      if (signing) agentUpdates.restoreSigning(signing);
      if (validThresholds) thresholds.save(validThresholds);
      if (validSchedules) maintenance.replaceSchedules(validSchedules);
      return count;
    } catch (err) {
      throw new BackupError(`Backup non valido: ${err.message}`, { cause: err });
    }
  }

  /** Ripristino dal pannello: applica il backup e ricomincia i controlli. */
  function restoreServers(backup) {
    const before = servers.listServers().map((s) => s.id);
    const count = applyBackup(backup);
    lifecycle.afterServersReplaced(
      before,
      backup.servers.map((s) => s.id),
    );
    poller.pollAll();
    return count;
  }

  function listBackupFiles() {
    let names;
    try {
      names = fs.readdirSync(backupDir());
    } catch {
      return [];
    }
    const items = [];
    for (const name of names) {
      if (!FILE_RE.test(name)) continue;
      try {
        const st = fs.statSync(path.join(backupDir(), name));
        items.push({ name, size: st.size, createdAt: st.mtime.toISOString() });
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
      }
    }
    return items.sort((a, b) => b.name.localeCompare(a.name)); // il nome contiene data e ora
  }

  /** Percorso di un backup automatico, solo se il nome è valido ed esiste. */
  function backupFilePath(name) {
    if (!FILE_RE.test(name || '')) return null;
    const file = path.join(backupDir(), name);
    return fs.existsSync(file) ? file : null;
  }

  let autoInFlight = null;

  /**
   * Crea un backup in data/backups, tiene gli ultimi BACKUP_KEEP e lo copia sulle destinazioni esterne.
   * Serializzato con lock così un tick automatico e un clic manuale non collidono mai sul file temporaneo.
   */
  async function runAutoBackup({ now = new Date(), force = false } = {}) {
    if (autoInFlight) return autoInFlight;
    const job = (async () => {
      if (!servers.listServers().length) return null;
      let name;
      let content;
      let tmp = null;
      try {
        fs.mkdirSync(backupDir(), { recursive: true, mode: 0o700 });
        name = backupFileName(now);
        content = await createBackup(config.backup.passphrase, { now });
        tmp = path.join(backupDir(), `.${name}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
        const fd = fs.openSync(tmp, 'w', 0o600);
        try {
          fs.writeSync(fd, content);
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        fs.renameSync(tmp, path.join(backupDir(), name));
        tmp = null;
        for (const old of listBackupFiles().slice(config.backup.keep))
          fs.rmSync(path.join(backupDir(), old.name), { force: true });
      } catch (err) {
        if (tmp) fs.rmSync(tmp, { force: true });
        systemIssues.setSystemIssue('auto-backup', {
          severity: 'critical',
          message: `Backup automatico non riuscito: ${err.message}`,
        });
        throw err;
      }
      systemIssues.setSystemIssue('auto-backup', null);
      log.info(`Backup automatico creato: ${name}`);
      let verification = null;
      try {
        verification = await verifyBackupFile(name, { now });
      } catch (err) {
        log.error('[backup] verifica integrità fallita:', err.message);
      }
      const copies = await offsite.copyOffsite({
        name,
        content,
        now,
        force,
        isBackupFile: (n) => FILE_RE.test(n),
      });
      return { name, verification, offsite: copies };
    })();
    autoInFlight = job.finally(() => {
      autoInFlight = null;
    });
    return autoInFlight;
  }

  /**
   * "Backup Drill" automatico o su richiesta: rilegge il file cifrato dal disco, lo decifra
   * in memoria (AES-256-GCM) e verifica struttura e integrità senza modificare nessun dato.
   */
  async function verifyBackupFile(targetName = null, { now = new Date() } = {}) {
    if (!config.backup.passphrase) {
      throw new BackupError('Imposta BACKUP_PASSPHRASE per verificare i backup automatici');
    }
    const picked = targetName || listBackupFiles()[0]?.name;
    if (!picked) throw new BackupError('Nessun file di backup automatico da verificare');
    const file = backupFilePath(picked);
    if (!file) throw new BackupError('File di backup non trovato');
    try {
      const raw = fs.readFileSync(file, 'utf8');
      const parsed = await openBackup(raw, config.backup.passphrase);
      if (parsed.notifications) validateImportedSettings(parsed.notifications);
      if (thresholds && parsed.thresholds) thresholds.validate(parsed.thresholds);
      if (maintenance && Array.isArray(parsed.maintenanceSchedules)) {
        maintenance.validateSchedules(parsed.maintenanceSchedules);
      }
      const result = {
        ok: true,
        name: picked,
        version: parsed.version,
        servers: parsed.servers.length,
        verifiedAt: now.toISOString(),
        error: null,
      };
      settings?.set(VERIFY_KEY, result);
      systemIssues?.setSystemIssue('auto-backup-verify', null);
      return result;
    } catch (err) {
      const result = {
        ok: false,
        name: picked,
        version: null,
        servers: 0,
        verifiedAt: now.toISOString(),
        error: err.message || 'Verifica fallita',
      };
      settings?.set(VERIFY_KEY, result);
      systemIssues?.setSystemIssue('auto-backup-verify', {
        severity: 'critical',
        category: 'proxpulse',
        link: '/backup',
        message: `Verifica integrità del backup ${picked} fallita: ${result.error}`,
      });
      throw err instanceof BackupError ? err : new BackupError(result.error, { cause: err });
    }
  }

  function autoBackupStatus() {
    const problems = config.backup.passphrase ? passphraseProblems(config.backup.passphrase) : [];
    const files = listBackupFiles();
    return {
      enabled: Boolean(config.backup.passphrase) && !problems.length,
      problems,
      keep: config.backup.keep,
      count: files.length,
      verification: settings?.get?.(VERIFY_KEY) || null,
    };
  }

  /** Un backup al giorno (controllo ogni ora). Restituisce la funzione di arresto. */
  function start() {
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

  return {
    createBackup,
    applyBackup,
    restoreServers,
    listBackupFiles,
    backupFilePath,
    runAutoBackup,
    verifyBackupFile,
    autoBackupStatus,
    start,
    backupDir,
  };
}
