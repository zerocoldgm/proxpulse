import path from 'node:path';

const env = process.env;
const num = (v, def) => (v === undefined || v === '' ? def : Number(v));

function parseTrustProxy(v) {
  if (v === undefined || v === '') return 'loopback';
  if (/^\d+$/.test(v)) return Number(v);
  if (v === 'true') return true;
  if (v === 'false') return false;
  return v;
}

export const config = {
  production: env.NODE_ENV === 'production',
  port: num(env.PORT, 8080),
  host: env.HOST || '0.0.0.0',
  dataDir: path.resolve(env.DATA_DIR || './data'),
  demoMode: env.DEMO_MODE === '1',

  auth: {
    /** Hash scrypt generato con `npm run hash-password` (consigliato in produzione). */
    passwordHash: env.ADMIN_PASSWORD_HASH || '',
    /** Password in chiaro: solo per sviluppo/LAN. */
    password: env.ADMIN_PASSWORD || '',
    minPasswordLength: 16,
    sessionHours: num(env.SESSION_HOURS, 12),
    sessionIdleMinutes: num(env.SESSION_IDLE_MINUTES, 120),
    secureCookies: env.SECURE_COOKIES === '1',
  },

  /** Chiave per cifrare i segreti salvati. Se vuota viene generata in DATA_DIR/secret.key */
  appSecret: env.APP_SECRET || '',
  /** Numero di proxy fidati davanti all'app (es. 1 con Caddy), vedi Express "trust proxy". */
  trustProxy: parseTrustProxy(env.TRUST_PROXY),
  /** URL pubblico (es. https://proxpulse.miodominio.it): usato per verificare l'origine delle richieste. */
  publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),

  pollIntervalSec: Math.max(10, num(env.POLL_INTERVAL, 30)),
  requestTimeoutMs: num(env.REQUEST_TIMEOUT_MS, 10000),

  thresholds: {
    storageWarn: num(env.STORAGE_WARN_PCT, 85),
    storageCrit: num(env.STORAGE_CRIT_PCT, 95),
    wearoutWarn: num(env.WEAROUT_WARN_PCT, 20), // vita residua SSD %
    wearoutCrit: num(env.WEAROUT_CRIT_PCT, 5),
    failedTaskHours: num(env.FAILED_TASK_HOURS, 24),
    agentStaleMin: num(env.AGENT_STALE_MIN, 3), // minuti senza report prima di considerare offline
    guestBackupWarnHours: num(env.GUEST_BACKUP_WARN_HOURS, 48), // VM/CT senza backup da più di…
    guestBackupCritHours: num(env.GUEST_BACKUP_CRIT_HOURS, 168),
    forecastDays: num(env.FORECAST_DAYS, 14), // avviso se uno storage si riempirà entro N giorni
  },

  backup: {
    /** Passphrase dei backup automatici giornalieri (vuota = disattivati). */
    passphrase: env.BACKUP_PASSPHRASE || '',
    keep: Math.max(1, num(env.BACKUP_KEEP, 14)),
  },
};
