/** Attesa massima di una risposta: oltre, la richiesta si considera persa. */
const TIMEOUT_MS = 60_000;
const NO_ANSWER = 'ProxPulse non risponde: controlla la connessione e riprova.';

/** ProxPulse non ha risposto (rete assente, server fermo o in riavvio): diverso da una risposta di errore. */
export class NetworkError extends Error {}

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
    throw new Error(data.error || `Errore HTTP ${res.status}`);
  }
  return res;
}

async function request(method, url, body) {
  const res = await send(method, url, body);
  return res.status === 204 ? null : res.json().catch(() => ({}));
}

/** POST che restituisce un file da scaricare (es. il backup). */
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
  get: (u) => request('GET', u),
  post: (u, b) => request('POST', u, b || {}),
  put: (u, b) => request('PUT', u, b),
  del: (u) => request('DELETE', u),
};
