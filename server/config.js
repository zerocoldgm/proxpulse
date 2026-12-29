import path from 'node:path';
import { parseAllowList } from './security/allow-ips.js';
import { validateTimeZone } from './lib/time.js';

const env = process.env;

/** Variabile numerica: un valore non numerico ferma l'avvio invece di disattivare in silenzio un controllo. */
function num(name, def, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return def;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max)
    throw new Error(`${name}="${raw}" non valido: serve un numero tra ${min} e ${max}`);
  return n;
}
const pct = { max: 100 };

function parseTrustProxy(v) {
  if (v === undefined || v === '') return 'loopback';
  if (/^\d+$/.test(v)) return Number(v);
  if (v === 'true') return true;
  if (v === 'false') return false;
  return v;
}

function parsePublicUrl(raw) {
  const clean = String(raw || '')
    .trim()
    .replace(/\/+$/, '');
  if (!clean) return '';
  try {
    const u = new URL(clean);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocol');
    return `${u.origin}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    throw new Error(
      `PUBLIC_URL="${raw}" non valido: indica un URL completo (es. https://proxpulse.miodominio.it)`,
    );
  }
}

export const config = {
  production: env.NODE_ENV === 'production',
  port: num('PORT', 8080, { min: 1, max: 65535 }),
  host: env.HOST || '0.0.0.0',
  timezone: validateTimeZone(env.APP_TIMEZONE),
  demoMode: env.DEMO_MODE === '1',
  /** La demo usa una cartella sua, per non mescolare dati simulati e reali. */
  dataDir: path.resolve(env.DATA_DIR || (env.DEMO_MODE === '1' ? './data-demo' : './data')),

  auth: {
    /** Hash scrypt generato con `npm run hash-password` (consigliato in produzione). */
    passwordHash: env.ADMIN_PASSWORD_HASH || '',
    /** Password in chiaro: solo per sviluppo/LAN. */
    password: env.ADMIN_PASSWORD || '',
    minPasswordLength: 16,
    sessionHours: num('SESSION_HOURS', 12, { min: 0.25, max: 24 * 30 }),
    sessionIdleMinutes: num('SESSION_IDLE_MINUTES', 120, { min: 1, max: 24 * 60 * 30 }),
    secureCookies: env.SECURE_COOKIES === '1',
  },

  /**
   * Indirizzi IP e reti sempre ammessi al pannello, oltre a quelli scelti dal pannello stesso
   * (vedi core/access.js). Gli agent delle sedi non ne risentono: i loro percorsi restano pubblici.
   */
  allowIps: parseAllowList(env.ADMIN_ALLOW_IPS),

  /** Chiave per cifrare i segreti salvati. Se vuota viene generata in DATA_DIR/secret.key */
  appSecret: env.APP_SECRET || '',
  /** Numero di proxy fidati davanti all'app (es. 1 con Caddy), vedi Express "trust proxy". */
  trustProxy: parseTrustProxy(env.TRUST_PROXY),
  /** URL pubblico (es. https://proxpulse.miodominio.it): usato per verificare l'origine delle richieste. */
  publicUrl: parsePublicUrl(env.PUBLIC_URL),

  pollIntervalSec: Math.max(10, num('POLL_INTERVAL', 30, { max: 3600 })),
  requestTimeoutMs: num('REQUEST_TIMEOUT_MS', 10000, { min: 1000, max: 120000 }),

  thresholds: {
    storageWarn: num('STORAGE_WARN_PCT', 85, pct),
    storageCrit: num('STORAGE_CRIT_PCT', 95, pct),
    wearoutWarn: num('WEAROUT_WARN_PCT', 20, pct), // vita residua SSD %
    wearoutCrit: num('WEAROUT_CRIT_PCT', 5, pct),
    diskTempWarn: num('DISK_TEMP_WARN', 55, { min: 20, max: 120 }), // temperatura dischi °C
    diskTempCrit: num('DISK_TEMP_CRIT', 65, { min: 20, max: 120 }),
    certWarnDays: num('CERT_WARN_DAYS', 30, { min: 1, max: 365 }), // scadenza certificato TLS del nodo (giorni)
    certCritDays: num('CERT_CRIT_DAYS', 7, { min: 0, max: 365 }),
    failedTaskHours: num('FAILED_TASK_HOURS', 24),
    agentStaleMin: num('AGENT_STALE_MIN', 3, { min: 2, max: 24 * 60 }), // minuti senza report prima di considerare offline
    guestBackupWarnHours: num('GUEST_BACKUP_WARN_HOURS', 48, { min: 1 }), // VM/CT senza backup da più di…
    guestBackupCritHours: num('GUEST_BACKUP_CRIT_HOURS', 168, { min: 1 }),
    forecastDays: num('FORECAST_DAYS', 14, { max: 365 }), // avviso se uno storage si riempirà entro N giorni
  },

  backup: {
    /** Passphrase dei backup automatici giornalieri (vuota = disattivati). */
    passphrase: env.BACKUP_PASSPHRASE || '',
    keep: Math.max(1, Math.floor(num('BACKUP_KEEP', 14, { max: 3650 }))),
  },
};
