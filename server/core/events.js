/**
 * Canale Server-Sent Events (SSE) per aggiornare in tempo reale il pannello e la modalità TV
 * appena arriva un report da un agent o cambia lo stato di un server.
 * Limite massimo di client e chiusura pulita allo spegnimento per evitare leak o processi appesi.
 */
export function createEvents({ maxClients = 100, pingMs = 25000 } = {}) {
  /** @type {Set<import('express').Response>} */
  const clients = new Set();
  /** @type {ReturnType<typeof setInterval> | null} */
  let pingTimer = null;

  function ensurePing() {
    if (pingTimer || !clients.size) return;
    pingTimer = setInterval(() => {
      for (const res of clients) {
        try {
          res.write(': ping\n\n');
        } catch {
          clients.delete(res);
        }
      }
      if (!clients.size && pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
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

    req.on('close', () => {
      clients.delete(res);
      stopPingIfEmpty();
    });
  }

  /** @param {string} [kind] @param {Record<string, unknown>} [meta] */
  function emit(kind = 'overview', meta = {}) {
    if (!clients.size) return;
    const line = `event: update\ndata: ${JSON.stringify({ kind, at: new Date().toISOString(), ...meta })}\n\n`;
    for (const res of clients) {
      try {
        res.write(line);
      } catch {
        clients.delete(res);
      }
    }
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
