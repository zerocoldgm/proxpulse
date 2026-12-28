/**
 * Canale Server-Sent Events (SSE) per aggiornare in tempo reale il pannello e la modalità TV
 * appena arriva un report da un agent o cambia lo stato di un server.
 * Limite massimo di client e chiusura pulita allo spegnimento per evitare leak o processi appesi.
 */
const MAX_BUFFERED_BYTES = 64 * 1024;

export function createEvents({ maxClients = 100, pingMs = 25000 } = {}) {
  /** @type {Set<import('express').Response>} */
  const clients = new Set();
  /** @type {ReturnType<typeof setInterval> | null} */
  let pingTimer = null;

  function drop(res) {
    clients.delete(res);
    try {
      if (!res.destroyed && !res.writableEnded) res.destroy();
    } catch {
      /* ignore */
    }
  }

  function safeWrite(res, chunk) {
    if (res.destroyed || res.writableEnded || res.writableLength > MAX_BUFFERED_BYTES) {
      drop(res);
      return;
    }
    try {
      res.write(chunk);
    } catch {
      drop(res);
    }
  }

  function ensurePing() {
    if (pingTimer || !clients.size) return;
    pingTimer = setInterval(() => {
      for (const res of [...clients]) safeWrite(res, ': ping\n\n');
      stopPingIfEmpty();
    }, pingMs);
    pingTimer.unref();
  }

  function stopPingIfEmpty() {
    if (!clients.size && pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  /** @param {import('express').Request} req @param {import('express').Response} res */
  function subscribe(req, res) {
    if (clients.size >= maxClients) {
      res.status(503).json({ error: 'Troppi client live collegati' });
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(`event: ready\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`);
    clients.add(res);
    ensurePing();

    const cleanup = () => {
      clients.delete(res);
      stopPingIfEmpty();
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  }

  /** @param {string} [kind] @param {Record<string, unknown>} [meta] */
  function emit(kind = 'overview', meta = {}) {
    if (!clients.size) return;
    const line = `event: update\ndata: ${JSON.stringify({ kind, at: new Date().toISOString(), ...meta })}\n\n`;
    for (const res of [...clients]) safeWrite(res, line);
    stopPingIfEmpty();
  }

  function closeAll() {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    for (const res of clients) {
      try {
        res.end();
      } catch {
        /* ignore */
      }
    }
    clients.clear();
  }

  return { subscribe, emit, closeAll, count: () => clients.size };
}
