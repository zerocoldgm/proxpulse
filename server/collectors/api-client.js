import https from 'node:https';
import { config } from '../config.js';

/** Client HTTPS per le API Proxmox (modalità "api"), con token API e verifica TLS/fingerprint. */

const agents = new Map();

function agentFor(server) {
  const key = `${server.id}|${server.verifyTls}|${server.fingerprint || ''}`;
  if (!agents.has(key)) {
    // Con fingerprint impostato verifichiamo il certificato a mano (supporta self-signed);
    // con verifyTls=false accettiamo qualunque certificato (tipico di Proxmox appena installato).
    agents.set(
      key,
      new https.Agent({
        keepAlive: true,
        maxSockets: 4,
        rejectUnauthorized: Boolean(server.verifyTls) && !server.fingerprint,
        // Con la ripresa di sessione TLS il certificato non viene ripresentato:
        // la disattiviamo così ogni nuova connessione verifica il fingerprint.
        maxCachedSessions: server.fingerprint ? 0 : 100,
      }),
    );
  }
  return agents.get(key);
}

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

export function createClient(server) {
  const agent = agentFor(server);
  const host = server.host.replace(/^\[|\]$/g, '');

  function get(apiPath, query) {
    const qs = query ? '?' + new URLSearchParams(query).toString() : '';
    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          host,
          port: server.port,
          path: `/api2/json${apiPath}${qs}`,
          method: 'GET',
          agent,
          headers: { Authorization: authHeader(server), Accept: 'application/json' },
          timeout: config.requestTimeoutMs,
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (c) => (body += c));
          res.on('end', () => {
            if (res.statusCode === 401)
              return reject(new ApiError('Autenticazione fallita: controlla token ID e secret', 401));
            if (res.statusCode === 403)
              return reject(new ApiError(`Permessi insufficienti per ${apiPath}`, 403));
            if (res.statusCode >= 400) {
              return reject(
                new ApiError(
                  `HTTP ${res.statusCode} su ${apiPath}: ${res.statusMessage || ''}`.trim(),
                  res.statusCode,
                ),
              );
            }
            try {
              resolve(JSON.parse(body).data);
            } catch {
              reject(new ApiError(`Risposta non valida da ${apiPath}`, res.statusCode));
            }
          });
        },
      );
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
      req.on('timeout', () => req.destroy(new ApiError(`Timeout dopo ${config.requestTimeoutMs} ms`)));
      req.on('error', (err) => reject(err instanceof ApiError ? err : new ApiError(humanizeNetError(err))));
      req.end();
    });
  }

  return { get };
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
