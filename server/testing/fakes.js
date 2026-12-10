import http from 'node:http';
import https from 'node:https';
import { SMTPServer } from 'smtp-server';

/** Server finti per i test: nessuna connessione verso l'esterno. */

/** Server HTTP finto che registra le richieste JSON (Telegram e webhook). */
export async function fakeHttp(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      requests.push({ url: req.url, body: JSON.parse(body || '{}') });
      const [status, data] = handler(req);
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close() };
}

/** Server SMTP finto con autenticazione. */
export async function fakeSmtp() {
  const mails = [];
  const server = new SMTPServer({
    authOptional: false,
    disabledCommands: ['STARTTLS'],
    allowInsecureAuth: true,
    onAuth: (auth, _s, cb) =>
      auth.username === 'alert@example.it' && auth.password === 'smtp-pass'
        ? cb(null, { user: auth.username })
        : cb(new Error('Credenziali errate')),
    onData(stream, session, cb) {
      let raw = '';
      stream.on('data', (c) => (raw += c));
      stream.on('end', () => {
        mails.push({ to: session.envelope.rcptTo.map((r) => r.address), raw });
        cb();
      });
    },
    logger: false,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.server.address().port, mails, close: () => server.close() };
}

/** Cartella WebDAV finta (PUT, DELETE, MKCOL, PROPFIND) con autenticazione Basic; HTTPS se riceve `tls`. */
export async function fakeWebdav({
  user = 'u1',
  password = 'dav-pass',
  folder = '/backup/',
  tls = null,
  host = '127.0.0.1',
  port = 0,
} = {}) {
  const files = new Map();
  let folderExists = false;
  const auth = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
  const handler = (req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.headers.authorization !== auth) return res.writeHead(401).end();
      const url = decodeURIComponent(req.url);
      if (!url.startsWith(folder)) return res.writeHead(403).end();
      const name = url.slice(folder.length);
      if (req.method === 'MKCOL') {
        folderExists = true;
        return res.writeHead(201).end();
      }
      if (!folderExists) return res.writeHead(409).end();
      if (req.method === 'PUT') {
        files.set(name, Buffer.concat(chunks).toString('utf8'));
        return res.writeHead(201).end();
      }
      if (req.method === 'DELETE') return res.writeHead(files.delete(name) ? 204 : 404).end();
      if (req.method === 'PROPFIND') {
        const hrefs = [folder, ...[...files.keys()].map((n) => folder + encodeURIComponent(n))];
        const body = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${hrefs
          .map((h) => `<d:response><d:href>${h}</d:href></d:response>`)
          .join('')}</d:multistatus>`;
        return res.writeHead(207, { 'Content-Type': 'application/xml' }).end(body);
      }
      res.writeHead(405).end();
    });
  };
  const server = tls ? https.createServer(tls, handler) : http.createServer(handler);
  await new Promise((r) => server.listen(port, host, r));
  return {
    url: `${tls ? 'https' : 'http'}://${host}:${server.address().port}${folder}`,
    files,
    close: () => server.close(),
  };
}
