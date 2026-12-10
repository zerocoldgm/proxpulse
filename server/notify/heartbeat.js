import { getSettings } from './settings.js';
import { log } from '../lib/log.js';

/**
 * Controllo esterno ("dead man's switch"): a ogni ciclo di controllo ProxPulse chiama l'indirizzo
 * di un servizio come healthchecks.io o Uptime Kuma (monitor "push"). Se le chiamate smettono di
 * arrivare, perché la VPS è spenta o ProxPulse è bloccato, è quel servizio ad avvisarti.
 */
const MIN_INTERVAL_MS = 60 * 1000;
const TIMEOUT_MS = 15000;
let lastAttempt = 0;
const status = { lastOkAt: null, lastErrorAt: null, lastError: null };

async function ping(url) {
  let res;
  try {
    res = await fetch(url, {
      headers: { 'User-Agent': 'ProxPulse' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const why = err.name === 'TimeoutError' ? 'nessuna risposta' : err.cause?.code || err.message;
    throw new Error(`${new URL(url).host} non raggiungibile (${why})`, { cause: err });
  }
  if (!res.ok) throw new Error(`risposta HTTP ${res.status}`);
}

function remember(err) {
  const at = new Date().toISOString();
  if (!err) Object.assign(status, { lastOkAt: at, lastError: null });
  else Object.assign(status, { lastErrorAt: at, lastError: err.message });
}

/** Chiamato alla fine di ogni ciclo di controllo; al massimo una chiamata al minuto. */
export async function beat(now = Date.now()) {
  const { enabled, url } = getSettings().heartbeat;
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
export async function testBeat(url) {
  try {
    await ping(url);
    remember(null);
  } catch (err) {
    remember(err);
    throw err;
  }
}

export const heartbeatStatus = () => ({ ...status });

/** Solo per i test. */
export function _resetHeartbeatForTests() {
  lastAttempt = 0;
  Object.assign(status, { lastOkAt: null, lastErrorAt: null, lastError: null });
}
