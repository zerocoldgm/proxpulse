import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import { encrypt, decrypt } from './crypto.js';

const file = () => path.join(config.dataDir, 'servers.json');
let servers = null;

function load() {
  if (servers) return servers;
  try {
    servers = JSON.parse(fs.readFileSync(file(), 'utf8'));
  } catch {
    servers = [];
  }
  return servers;
}

function save() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const tmp = file() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(servers, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file());
}

const TYPES = ['pve', 'pbs'];

export function validate(input, { partial = false } = {}) {
  const errors = [];
  const out = {};
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  if (!partial || 'name' in input) {
    out.name = str(input.name);
    if (!out.name) errors.push('Nome obbligatorio');
  }
  if (!partial || 'type' in input) {
    out.type = str(input.type);
    if (!TYPES.includes(out.type)) errors.push('Tipo deve essere "pve" o "pbs"');
  }
  if (!partial || 'host' in input) {
    out.host = str(input.host).replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!/^[a-zA-Z0-9.\-:\[\]]+$/.test(out.host)) errors.push('Host non valido');
  }
  if ('port' in input || !partial) {
    const p = Number(input.port || (input.type === 'pbs' ? 8007 : 8006));
    if (!Number.isInteger(p) || p < 1 || p > 65535) errors.push('Porta non valida');
    out.port = p;
  }
  if (!partial || 'tokenId' in input) {
    out.tokenId = str(input.tokenId);
    if (!/^[^@\s]+@[^!\s]+![^\s]+$/.test(out.tokenId)) errors.push('Token ID nel formato utente@realm!nometoken');
  }
  if (!partial || (input.tokenSecret !== undefined && input.tokenSecret !== '')) {
    const s = str(input.tokenSecret);
    if (!s) errors.push('Secret del token obbligatorio');
    else out.tokenSecret = s;
  }
  if ('verifyTls' in input) out.verifyTls = Boolean(input.verifyTls);
  else if (!partial) out.verifyTls = false;
  if ('fingerprint' in input) {
    const fp = str(input.fingerprint).toUpperCase();
    if (fp && !/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fp)) errors.push('Fingerprint SHA-256 non valido (formato AA:BB:...)');
    out.fingerprint = fp;
  }
  if ('enabled' in input) out.enabled = Boolean(input.enabled);
  else if (!partial) out.enabled = true;
  return { errors, value: out };
}

function toPublic(s) {
  const { tokenSecretEnc, agentTokenEnc, agentTokenHash, ...rest } = s;
  return { ...rest, hasSecret: Boolean(tokenSecretEnc) };
}

/* ---------- Token dell'agent RAID (uno per server, valido per tutti i suoi nodi) ---------- */

const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

function newAgentToken(s) {
  const token = `ppa_${crypto.randomBytes(20).toString('hex')}`;
  s.agentTokenEnc = encrypt(token);
  s.agentTokenHash = sha(token);
  return token;
}

/** Restituisce il token dell'agent, creandolo se il server non ne ha ancora uno. */
export function getAgentToken(id) {
  const s = load().find((x) => x.id === id);
  if (!s) return null;
  if (!s.agentTokenEnc) {
    const t = newAgentToken(s);
    save();
    return t;
  }
  return decrypt(s.agentTokenEnc);
}

export function regenerateAgentToken(id) {
  const s = load().find((x) => x.id === id);
  if (!s) return null;
  const t = newAgentToken(s);
  save();
  return t;
}

export function findServerByAgentToken(token) {
  if (!/^ppa_[a-f0-9]{40}$/.test(token || '')) return null;
  const h = Buffer.from(sha(token));
  const s = load().find((x) => x.agentTokenHash && crypto.timingSafeEqual(Buffer.from(x.agentTokenHash), h));
  return s ? toPublic(s) : null;
}

export function listServers() {
  return load().map(toPublic);
}

export function getServer(id) {
  const s = load().find((x) => x.id === id);
  return s ? toPublic(s) : null;
}

/** Versione con il secret in chiaro, solo per uso interno (poller). */
export function getServerWithSecret(id) {
  const s = load().find((x) => x.id === id);
  if (!s) return null;
  return { ...toPublic(s), tokenSecret: decrypt(s.tokenSecretEnc) };
}

export function listServersWithSecret() {
  return load().map((s) => ({ ...toPublic(s), tokenSecret: decrypt(s.tokenSecretEnc) }));
}

export function createServer(value) {
  const { tokenSecret, ...rest } = value;
  const s = {
    id: crypto.randomUUID(),
    ...rest,
    tokenSecretEnc: encrypt(tokenSecret),
    createdAt: new Date().toISOString(),
  };
  newAgentToken(s);
  load().push(s);
  save();
  return toPublic(s);
}

export function updateServer(id, value) {
  const list = load();
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const { tokenSecret, ...rest } = value;
  list[i] = { ...list[i], ...rest, updatedAt: new Date().toISOString() };
  if (tokenSecret) list[i].tokenSecretEnc = encrypt(tokenSecret);
  save();
  return toPublic(list[i]);
}

export function deleteServer(id) {
  const list = load();
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) return false;
  list.splice(i, 1);
  save();
  return true;
}
