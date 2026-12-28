import https from 'node:https';

/** Client HTTPS per le API Proxmox (modalità "api"), con token API e verifica TLS/fingerprint. */

const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

export function authHeader(server) {
  // PVE: PVEAPIToken=user@realm!tokenid=SECRET   PBS: PBSAPIToken=user@realm!tokenid:SECRET
  return server.type === 'pbs'
    ? `PBSAPIToken=${server.tokenId}:${server.tokenSecret}`
    : `PVEAPIToken=${server.tokenId}=${server.tokenSecret}`;
}

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/**
 * Client per un controllo: le richieste riusano le stesse connessioni, close() le chiude alla fine.
 * @param {object} server            host, port, type, tokenId, tokenSecret, verifyTls, fingerprint
 * @param {{ timeoutMs: number }} options
 */
export function createClient(server, { timeoutMs }) {
  // Con fingerprint impostato verifichiamo il certificato a mano (supporta self-signed);
  // con verifyTls=false accettiamo qualunque certificato (tipico di Proxmox appena installato).
  const agent = new https.Agent({
    keepAlive: true,
    maxSockets: 4,
    rejectUnauthorized: Boolean(server.verifyTls) && !server.fingerprint,
    // Con la ripresa di sessione TLS il certificato non viene ripresentato:
    // la disattiviamo così ogni nuova connessione verifica il fingerprint.
    maxCachedSessions: server.fingerprint ? 0 : 100,
  });
  const host = server.host.replace(/^\[|\]$/g, '');

  function get(apiPath, query) {
    const qs = query ? '?' + new URLSearchParams(query).toString() : '';
    const totalDeadlineMs = Math.max(timeoutMs * 2, timeoutMs + 5000);
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (fn, arg) => {
        if (done) return;
        done = true;
        clearTimeout(deadline);
        fn(arg);
      };
      const req = https.request(
        {
          host,
          port: server.port,
          path: `/api2/json${apiPath}${qs}`,
          method: 'GET',
          agent,
          headers: { Authorization: authHeader(server), Accept: 'application/json' },
          timeout: timeoutMs,
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (c) => {
            body += c;
            if (body.length > MAX_RESPONSE_BYTES)
              req.destroy(new ApiError(`Risposta troppo grande da ${apiPath}`));
          });
          res.on('end', () => {
            if (res.statusCode === 401)
              return finish(reject, new ApiError('Autenticazione fallita: controlla token ID e secret', 401));
            if (res.statusCode === 403)
              return finish(reject, new ApiError(`Permessi insufficienti per ${apiPath}`, 403));
            if (res.statusCode >= 400) {
              return finish(
                reject,
                new ApiError(
                  `HTTP ${res.statusCode} su ${apiPath}: ${res.statusMessage || ''}`.trim(),
                  res.statusCode,
                ),
              );
            }
            try {
              finish(resolve, JSON.parse(body).data);
            } catch {
              finish(reject, new ApiError(`Risposta non valida da ${apiPath}`, res.statusCode));
            }
          });
        },
      );
      // Scadenza totale assoluta: anche se il server invia 1 byte al secondo non può bloccare pollAll()
      const deadline = setTimeout(
        () => req.destroy(new ApiError(`Timeout totale dopo ${totalDeadlineMs} ms`)),
        totalDeadlineMs,
      );
      deadline.unref();
      req.on('socket', (socket) => {
        if (!server.fingerprint) return;
        const check = () => {
          const fp = socket.getPeerCertificate()?.fingerprint256;
          if (!fp || fp.toUpperCase() !== server.fingerprint.toUpperCase()) {
            req.destroy(
              new ApiError(`Fingerprint del certificato non corrispondente (ricevuto ${fp || 'nessuno'})`),
            );
          }
        };
        if (socket.encrypted && !socket.connecting && socket.getPeerCertificate) check();
        else socket.once('secureConnect', check);
      });
      req.on('timeout', () => req.destroy(new ApiError(`Timeout dopo ${timeoutMs} ms`)));
      req.on('error', (err) =>
        finish(reject, err instanceof ApiError ? err : new ApiError(humanizeNetError(err))),
      );
      req.end();
    });
  }

  return { get, close: () => agent.destroy() };
}

function humanizeNetError(err) {
  switch (err.code) {
    case 'ECONNREFUSED':
      return 'Connessione rifiutata (servizio non attivo o porta errata)';
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'Host non raggiungibile';
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'Hostname non risolvibile (DNS)';
    case 'ECONNRESET':
      return 'Connessione interrotta dal server';
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
      return 'Certificato self-signed: disattiva "Verifica TLS" oppure imposta il fingerprint';
    default:
      return err.message || String(err);
  }
}
