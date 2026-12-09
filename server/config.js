import path from 'node:path';

const env = process.env;

export const config = {
  port: Number(env.PORT || 8080),
  host: env.HOST || '0.0.0.0',
  dataDir: path.resolve(env.DATA_DIR || './data'),
  // Password di accesso alla dashboard (obbligatoria fuori dalla modalità demo)
  adminPassword: env.ADMIN_PASSWORD || '',
  // Chiave usata per cifrare i token API salvati su disco. Se assente viene generata in DATA_DIR/secret.key
  appSecret: env.APP_SECRET || '',
  pollIntervalSec: Math.max(10, Number(env.POLL_INTERVAL || 30)),
  requestTimeoutMs: Number(env.REQUEST_TIMEOUT_MS || 10000),
  sessionHours: Number(env.SESSION_HOURS || 12),
  secureCookies: env.SECURE_COOKIES === '1',
  demoMode: env.DEMO_MODE === '1',
  thresholds: {
    storageWarn: Number(env.STORAGE_WARN_PCT || 85),
    storageCrit: Number(env.STORAGE_CRIT_PCT || 95),
    wearoutWarn: Number(env.WEAROUT_WARN_PCT || 20), // vita residua SSD %
    wearoutCrit: Number(env.WEAROUT_CRIT_PCT || 5),
    failedTaskHours: Number(env.FAILED_TASK_HOURS || 24),
    agentStaleMin: Number(env.AGENT_STALE_MIN || 5), // minuti senza report prima dell'avviso
  },
  notify: {
    webhookUrl: env.NOTIFY_WEBHOOK_URL || '',
    telegramToken: env.TELEGRAM_BOT_TOKEN || '',
    telegramChatId: env.TELEGRAM_CHAT_ID || '',
  },
};
