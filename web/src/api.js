/** Attesa massima di una risposta: oltre, la richiesta si considera persa. */
const TIMEOUT_MS = 60_000;
const NO_ANSWER = 'ProxPulse non risponde: controlla la connessione e riprova.';

/** ProxPulse non ha risposto (rete assente, server fermo o in riavvio): diverso da una risposta di errore. */
export class NetworkError extends Error {}

/** Risposta di errore HTTP con eventuale payload JSON (es. `requires2fa`). */
export class ApiError extends Error {
  /** @param {string} message @param {any} [data] */
  constructor(message, data = {}) {
    super(message);
    this.data = data;
  }
}

/** Testo da mostrare per un errore qualsiasi. */
export const errorText = (/** @type {unknown} */ err) => (err instanceof Error ? err.message : String(err));

/**
 * @param {string} method
 * @param {string} url
 * @param {unknown} [body]
 */
async function send(method, url, body) {
  let res;
  try {
    res = await fetch(`/api${url}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new NetworkError(NO_ANSWER);
  }
  // risposte del proxy davanti a ProxPulse mentre l'app è ferma o si riavvia
  if (res.status >= 502 && res.status <= 504) throw new NetworkError(NO_ANSWER);
  if (res.status === 401 && url !== '/login') window.dispatchEvent(new Event('pp:unauthorized'));
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.error || `Errore HTTP ${res.status}`, data);
  }
  return res;
}

/**
 * @param {string} method
 * @param {string} url
 * @param {unknown} [body]
 * @returns {Promise<any>}
 */
async function request(method, url, body) {
  const res = await send(method, url, body);
  return res.status === 204 ? null : res.json().catch(() => ({}));
}

/**
 * POST che restituisce un file da scaricare (es. il backup).
 * @param {string} url
 * @param {unknown} [body]
 */
async function download(url, body) {
  const res = await send('POST', url, body);
  const name = /filename="?([^";]+)"?/.exec(res.headers.get('content-disposition') || '')?.[1] || 'download';
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await res.blob());
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  return name;
}

export const api = {
  download,
  /** @param {string} u */
  get: (u) => request('GET', u),
  /**
   * @param {string} u
   * @param {unknown} [b]
   */
  post: (u, b) => request('POST', u, b || {}),
  /**
   * @param {string} u
   * @param {unknown} b
   */
  put: (u, b) => request('PUT', u, b),
  /** @param {string} u */
  del: (u) => request('DELETE', u),
};
