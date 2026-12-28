import { log } from '../lib/log.js';

/**
 * Controllo esterno ("dead man's switch"): a ogni ciclo di controllo ProxPulse chiama l'indirizzo
 * di un servizio come healthchecks.io o Uptime Kuma (monitor "push"). Se le chiamate smettono di
 * arrivare, perché la VPS è spenta o ProxPulse è bloccato, è quel servizio ad avvisarti.
 */
const MIN_INTERVAL_MS = 60 * 1000;
const TIMEOUT_MS = 15000;
function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return 'destinazione';
  }
}

async function ping(url) {
  let res;
  try {
    res = await fetch(url, {
      headers: { 'User-Agent': 'ProxPulse' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const why = err.name === 'TimeoutError' ? 'nessuna risposta' : err.cause?.code || err.message;
    throw new Error(`${hostOf(url)} non raggiungibile (${why})`, { cause: err });
  }
  await res.body?.cancel().catch(() => {});
  if (!res.ok) throw new Error(`risposta HTTP ${res.status}`);
}

export function createHeartbeat({ notifySettings }) {
  let lastAttempt = 0;
  const status = { lastOkAt: null, lastErrorAt: null, lastError: null };

  function remember(err) {
    const at = new Date().toISOString();
    if (!err) Object.assign(status, { lastOkAt: at, lastError: null });
    else Object.assign(status, { lastErrorAt: at, lastError: err.message });
  }

  /** Chiamato alla fine di ogni ciclo di controllo; al massimo una chiamata al minuto. */
  async function beat(now = Date.now()) {
    const { enabled, url } = notifySettings.getSettings().heartbeat;
    if (!enabled || !url || now - lastAttempt < MIN_INTERVAL_MS) return;
    lastAttempt = now;
    try {
      await ping(url);
      remember(null);
    } catch (err) {
      if (!status.lastError) log.warn(`[controllo esterno] chiamata non riuscita: ${err.message}`);
      remember(err);
    }
  }

  /** Prova dal pannello, con l'indirizzo del form. Lancia l'errore se non riesce. */
  async function testBeat(url) {
    try {
      await ping(url);
      remember(null);
    } catch (err) {
      remember(err);
      throw err;
    }
  }

  const heartbeatStatus = () => ({ ...status });

  return { beat, testBeat, heartbeatStatus };
}
