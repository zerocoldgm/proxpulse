import nodeCrypto from 'node:crypto';

/**
 * Archivio dei server monitorati (data/servers.json, permessi 600).
 * Segreti (secret del token Proxmox, token agent) salvati cifrati AES-256-GCM.
 *
 * Ogni server (un cluster Proxmox VE, un nodo singolo o un Backup Server) appartiene a una sede
 * (`site`, es. "Milano"): una sede può contenere più server, ognuno con il suo token.
 *
 * mode "agent": la sede invia i dati a ProxPulse (consigliato, nessuna porta da aprire)
 * mode "api":   ProxPulse interroga direttamente le API Proxmox (stessa rete o VPN)
 */
export const MODES = ['agent', 'api'];
export const TYPES = ['pve', 'pbs'];
export const PROFILES = ['full', 'essential'];
const AGENT_TOKEN_RE = /^ppa_[a-f0-9]{40}$/;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha256 = (v) => nodeCrypto.createHash('sha256').update(v).digest('hex');

function toPublic(s) {
  const { tokenSecretEnc, agentTokenEnc, agentTokenHash, ...rest } = s;
  return { ...rest, hasSecret: Boolean(tokenSecretEnc) };
}

/* ---------------- Validazione ---------------- */

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const SITE_MAX = 60;
export const cleanSite = (v) => str(v).replace(/\s+/g, ' ').slice(0, SITE_MAX);

const cleanHttpUrl = (raw) => {
  const s = str(raw).slice(0, 220);
  if (!s) return '';
  if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(s)) return null;
  return s;
};

const TAG_RE = /^[a-z0-9][a-z0-9._-]{0,23}$/;
const MAX_TAGS = 8;

export function cleanTags(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,;]+/).filter(Boolean) : [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const t = String(item || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24);
    if (!t || !TAG_RE.test(t) || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

const OVERRIDE_BOUNDS = {
  diskTempWarn: [30, 90, 'Temperatura attenzione (°C)'],
  diskTempCrit: [40, 110, 'Temperatura critica (°C)'],
  storageWarn: [50, 98, 'Storage attenzione (%)'],
  storageCrit: [60, 100, 'Storage critico (%)'],
  wearoutWarn: [5, 80, 'Vita SSD attenzione (%)'],
  wearoutCrit: [0, 50, 'Vita SSD critica (%)'],
  certWarnDays: [3, 180, 'Certificati TLS attenzione (giorni)'],
  certCritDays: [1, 60, 'Certificati TLS critico (giorni)'],
  guestBackupWarnHours: [6, 720, 'Backup attenzione (ore)'],
  guestBackupCritHours: [12, 2160, 'Backup critico (ore)'],
};

function validateThresholdOverrides(raw, errors) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, [min, max, label]] of Object.entries(OVERRIDE_BOUNDS)) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') continue;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) {
      errors.push(`${label}: inserisci un numero tra ${min} e ${max}`);
    } else {
      out[k] = Math.round(n);
    }
  }
  if (
    out.diskTempWarn !== undefined &&
    out.diskTempCrit !== undefined &&
    out.diskTempWarn >= out.diskTempCrit
  )
    errors.push('Override temperatura: attenzione deve essere minore di critica');
  if (out.storageWarn !== undefined && out.storageCrit !== undefined && out.storageWarn >= out.storageCrit)
    errors.push('Override storage: attenzione deve essere minore di critico');
  if (out.wearoutWarn !== undefined && out.wearoutCrit !== undefined && out.wearoutCrit >= out.wearoutWarn)
    errors.push('Override vita SSD: critica deve essere minore di attenzione');
  if (
    out.certWarnDays !== undefined &&
    out.certCritDays !== undefined &&
    out.certCritDays >= out.certWarnDays
  )
    errors.push('Override TLS: giorni critici devono essere minori di attenzione');
  if (
    out.guestBackupWarnHours !== undefined &&
    out.guestBackupCritHours !== undefined &&
    out.guestBackupWarnHours >= out.guestBackupCritHours
  )
    errors.push('Override backup: ore attenzione devono essere minori di critiche');
  return out;
}

/** Calcola le soglie effettive per uno specifico server unendo globali + override per-server. */
export function effectiveThresholds(globalThresholds, server) {
  const ov = server?.thresholdOverrides;
  if (!ov || typeof ov !== 'object') return globalThresholds;
  const merged = { ...globalThresholds, ...ov };
  // Garantisce coerenza anche se l'utente imposta solo warn oppure solo crit
  if (merged.diskTempWarn >= merged.diskTempCrit) merged.diskTempCrit = merged.diskTempWarn + 5;
  if (merged.storageWarn >= merged.storageCrit) merged.storageCrit = Math.min(100, merged.storageWarn + 5);
  if (merged.wearoutCrit >= merged.wearoutWarn) merged.wearoutCrit = Math.max(0, merged.wearoutWarn - 5);
  if (merged.certCritDays >= merged.certWarnDays) merged.certCritDays = Math.max(1, merged.certWarnDays - 5);
  if (merged.guestBackupWarnHours >= merged.guestBackupCritHours)
    merged.guestBackupCritHours = merged.guestBackupWarnHours + 24;
  return merged;
}

/**
 * Valida i dati inviati dal form. Con `existing` (modifica) i campi assenti restano invariati.
 * Restituisce { errors, value } con solo i campi ammessi.
 */
export function validateServer(input, existing = null) {
  const src = input && typeof input === 'object' ? input : {};
  const has = (k) => Object.prototype.hasOwnProperty.call(src, k);
  const errors = [];
  const value = {};
  const mode = has('mode') ? str(src.mode) : existing?.mode || 'agent';
  const type = has('type') ? str(src.type) : existing?.type || 'pve';

  if (!MODES.includes(mode)) errors.push('Modalità di collegamento non valida');
  if (!TYPES.includes(type)) errors.push('Tipo deve essere "pve" o "pbs"');
  value.mode = mode;
  value.type = type;

  if (!existing || has('name')) {
    value.name = str(src.name).slice(0, 80);
    if (!value.name) errors.push('Nome obbligatorio');
  }
  if (!existing || has('site')) value.site = cleanSite(src.site);
  if (has('guiUrl')) {
    const u = cleanHttpUrl(src.guiUrl);
    if (u === null) errors.push('Indirizzo GUI Proxmox non valido (deve iniziare con http:// o https://)');
    else value.guiUrl = u;
  }
  if (has('bmcUrl')) {
    const u = cleanHttpUrl(src.bmcUrl);
    if (u === null)
      errors.push('Indirizzo iDRAC / iLO / IPMI non valido (deve iniziare con http:// o https://)');
    else value.bmcUrl = u;
  }
  if (has('notes')) value.notes = str(src.notes).slice(0, 600);
  if (has('tags')) value.tags = cleanTags(src.tags);
  if (has('thresholdOverrides'))
    value.thresholdOverrides = validateThresholdOverrides(src.thresholdOverrides, errors);
  if (has('enabled') || !existing) value.enabled = has('enabled') ? Boolean(src.enabled) : true;
  if (has('profile')) {
    const profile = str(src.profile) || 'full';
    if (!PROFILES.includes(profile)) errors.push('Profilo di monitoraggio non valido');
    else value.profile = profile;
  } else if (!existing) {
    value.profile = 'full';
  }

  if (mode === 'api') {
    const needAll = !existing || existing.mode !== 'api';
    if (needAll || has('host')) {
      value.host = str(src.host)
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '');
      if (!/^[a-zA-Z0-9.\-:[\]]{1,253}$/.test(value.host)) errors.push('Host non valido');
    }
    if (needAll || has('port')) {
      value.port = Number(src.port || (type === 'pbs' ? 8007 : 8006));
      if (!Number.isInteger(value.port) || value.port < 1 || value.port > 65535)
        errors.push('Porta non valida');
    }
    if (needAll || has('tokenId')) {
      value.tokenId = str(src.tokenId);
      if (!/^[^@\s]+@[^!\s]+![^\s]+$/.test(value.tokenId))
        errors.push('Token ID nel formato utente@realm!nometoken');
    }
    const secret = str(src.tokenSecret);
    if (secret) value.tokenSecret = secret.slice(0, 200);
    else if (needAll || !existing?.hasSecret) errors.push('Secret del token obbligatorio');
    if (has('verifyTls')) value.verifyTls = Boolean(src.verifyTls);
    if (has('fingerprint')) {
      value.fingerprint = str(src.fingerprint).toUpperCase();
      if (value.fingerprint && !/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(value.fingerprint)) {
        errors.push('Fingerprint SHA-256 non valido (formato AA:BB:...)');
      }
    }
  }
  return { errors, value };
}

const VMID_RE = /^\d{1,9}$/;
const cleanIgnore = (list) =>
  Array.isArray(list) ? [...new Set(list.map(String).filter((v) => VMID_RE.test(v)))].slice(0, 1000) : [];

/** Archivio dei server (servers.json) con i segreti cifrati da `crypto`. */
export function createServers({ store, crypto }) {
  const { encrypt, decrypt } = crypto;
  const doc = store.document({
    file: 'servers.json',
    initial: () => [],
    migrate: {
      // versione 1: i server registrati prima della modalità agent erano tutti a connessione diretta
      1: (list) => list.map((s) => ({ mode: 'api', ...s })),
    },
  });
  const load = () => doc.get();
  const save = () => doc.changed();
  const find = (id) => load().find((s) => s.id === id);

  /* ---------------- Lettura ---------------- */

  const listServers = () => load().map(toPublic);
  const getServer = (id) => (find(id) ? toPublic(find(id)) : null);

  /** Include il secret Proxmox in chiaro: solo per uso interno (collector in modalità api). */
  function listServersWithSecrets() {
    return load().map((s) => ({
      ...toPublic(s),
      tokenSecret: s.tokenSecretEnc ? decrypt(s.tokenSecretEnc) : '',
    }));
  }

  function getServerWithSecret(id) {
    const s = find(id);
    return s ? { ...toPublic(s), tokenSecret: s.tokenSecretEnc ? decrypt(s.tokenSecretEnc) : '' } : null;
  }

  /* ---------------- Scrittura ---------------- */

  /** La stessa sede scritta in modo diverso ("milano", "Milano ") diventa quella già esistente. */
  function canonicalSite(name, list) {
    const key = name.toLowerCase();
    return list.find((s) => s.site && s.site.toLowerCase() === key)?.site || name;
  }

  /** `list`: i server tra cui cercare la sede già esistente (di solito quelli salvati). */
  function applySecrets(target, value, list = load()) {
    const { tokenSecret, ...rest } = value;
    Object.assign(target, rest);
    if ('site' in rest) {
      if (rest.site) target.site = canonicalSite(rest.site, list);
      else delete target.site;
    }
    if ('tags' in rest && (!Array.isArray(rest.tags) || !rest.tags.length)) delete target.tags;
    if (
      'thresholdOverrides' in rest &&
      (!rest.thresholdOverrides || !Object.keys(rest.thresholdOverrides).length)
    )
      delete target.thresholdOverrides;
    if (tokenSecret) target.tokenSecretEnc = encrypt(tokenSecret);
    if (target.mode === 'agent') {
      for (const k of ['host', 'port', 'tokenId', 'tokenSecretEnc', 'verifyTls', 'fingerprint'])
        delete target[k];
    }
  }

  function createServer(value) {
    const s = { id: nodeCrypto.randomUUID(), createdAt: new Date().toISOString() };
    applySecrets(s, value);
    issueAgentToken(s);
    load().push(s);
    save();
    return toPublic(s);
  }

  function updateServer(id, value) {
    const s = find(id);
    if (!s) return null;
    applySecrets(s, value);
    s.updatedAt = new Date().toISOString();
    save();
    return toPublic(s);
  }

  function deleteServer(id) {
    const list = load();
    const i = list.findIndex((s) => s.id === id);
    if (i < 0) return false;
    list.splice(i, 1);
    save();
    return true;
  }

  /**
   * Rinomina una sede (tutti i suoi server). Se il nuovo nome è quello di un'altra sede, le unisce.
   * Restituisce il numero di server spostati, o null se il nome non è valido.
   */
  function renameSite(from, to) {
    const source = cleanSite(from);
    const target = cleanSite(to);
    if (!source || !target) return null;
    const moving = load().filter((s) => s.site === source);
    if (!moving.length) return 0;
    const key = target.toLowerCase();
    const other = load().find((s) => s.site && s.site !== source && s.site.toLowerCase() === key);
    for (const s of moving) s.site = other ? other.site : target;
    save();
    return moving.length;
  }

  /* ---------------- VM/CT escluse dal controllo dei backup ---------------- */

  /** Esclude (o riammette) una VM/CT dal controllo dei backup, es. macchine di test. */
  function setBackupIgnore(id, vmid, ignore) {
    const s = find(id);
    if (!s || !VMID_RE.test(String(vmid))) return null;
    const set = new Set(s.backupIgnore || []);
    if (ignore) set.add(String(vmid));
    else set.delete(String(vmid));
    s.backupIgnore = [...set].sort((a, b) => a - b);
    if (!s.backupIgnore.length) delete s.backupIgnore;
    save();
    return s.backupIgnore || [];
  }

  /** Aggiorna il tipo (PVE/PBS) quando l'agent rileva un prodotto diverso da quello scelto. */
  function setServerType(id, type) {
    const s = find(id);
    if (!s || !TYPES.includes(type) || s.type === type) return;
    s.type = type;
    save();
  }

  /* ---------------- Token dell'agent ---------------- */

  function issueAgentToken(s) {
    const token = `ppa_${nodeCrypto.randomBytes(20).toString('hex')}`;
    s.agentTokenEnc = encrypt(token);
    s.agentTokenHash = sha256(token);
    return token;
  }

  /** Token dell'agent (creato al volo per i server registrati con versioni precedenti). */
  function getAgentToken(id) {
    const s = find(id);
    if (!s) return null;
    if (!s.agentTokenEnc) {
      const token = issueAgentToken(s);
      save();
      return token;
    }
    return decrypt(s.agentTokenEnc);
  }

  function regenerateAgentToken(id) {
    const s = find(id);
    if (!s) return null;
    const token = issueAgentToken(s);
    save();
    return token;
  }

  /** Il token viene confrontato tramite il suo hash SHA-256, in tempo costante. */
  function findServerByAgentToken(token) {
    if (!AGENT_TOKEN_RE.test(token || '')) return null;
    const h = Buffer.from(sha256(token));
    const s = load().find(
      (x) => x.agentTokenHash && nodeCrypto.timingSafeEqual(Buffer.from(x.agentTokenHash), h),
    );
    return s ? toPublic(s) : null;
  }

  /* ---------------- Backup ---------------- */

  const BACKUP_FIELDS = [
    'id',
    'name',
    'site',
    'type',
    'mode',
    'enabled',
    'profile',
    'guiUrl',
    'bmcUrl',
    'notes',
    'tags',
    'thresholdOverrides',
    'createdAt',
    'updatedAt',
    'backupIgnore',
  ];
  const API_FIELDS = ['host', 'port', 'tokenId', 'verifyTls', 'fingerprint'];

  /**
   * Elenco completo per il backup, con i segreti IN CHIARO (token agent e secret Proxmox):
   * il file di backup viene poi cifrato con la passphrase. Così il ripristino funziona anche
   * su un server con una chiave di cifratura diversa, e gli agent restano collegati.
   */
  function exportServers() {
    return load().map((s) => {
      const out = {};
      for (const k of [...BACKUP_FIELDS, ...(s.mode === 'api' ? API_FIELDS : [])]) if (k in s) out[k] = s[k];
      if (s.agentTokenEnc) out.agentToken = decrypt(s.agentTokenEnc);
      if (s.tokenSecretEnc) out.tokenSecret = decrypt(s.tokenSecretEnc);
      return out;
    });
  }

  /** Sostituisce tutti i server con quelli del backup, cifrando i segreti con la chiave locale. */
  function replaceServers(list) {
    if (!Array.isArray(list)) throw new Error('Backup senza elenco dei server');
    const seen = new Set();
    // il ripristino non legge i server attuali: deve funzionare anche se servers.json è danneggiato
    const next = [];
    for (const [i, item] of list.entries()) {
      const label = `server ${i + 1}`;
      if (!UUID_RE.test(item?.id || '') || seen.has(item.id)) throw new Error(`${label}: id non valido`);
      seen.add(item.id);
      const { errors, value } = validateServer(item);
      if (errors.length) throw new Error(`${label} (${item.name || 'senza nome'}): ${errors.join(', ')}`);
      if (item.agentToken !== undefined && !AGENT_TOKEN_RE.test(item.agentToken))
        throw new Error(`${label}: token agent non valido`);
      const s = { id: item.id, createdAt: item.createdAt || new Date().toISOString() };
      if (item.updatedAt) s.updatedAt = item.updatedAt;
      const ignore = cleanIgnore(item.backupIgnore);
      if (ignore.length) s.backupIgnore = ignore;
      applySecrets(s, value, next);
      if (item.agentToken) {
        s.agentTokenEnc = encrypt(item.agentToken);
        s.agentTokenHash = sha256(item.agentToken);
      } else issueAgentToken(s);
      next.push(s);
    }
    doc.set(next);
    return next.length;
  }

  return {
    listServers,
    getServer,
    listServersWithSecrets,
    getServerWithSecret,
    createServer,
    updateServer,
    deleteServer,
    renameSite,
    setBackupIgnore,
    setServerType,
    getAgentToken,
    regenerateAgentToken,
    findServerByAgentToken,
    exportServers,
    replaceServers,
  };
}
