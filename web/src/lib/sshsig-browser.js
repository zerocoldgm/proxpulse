// @ts-check
/**
 * Firma OpenSSH Ed25519 (protocollo SSHSIG v1) direttamente nel browser con WebCrypto.
 * La chiave privata rimane sempre sul computer dell'amministratore (file .ppkey) e non tocca mai la VPS:
 * al server vengono inviate soltanto la chiave pubblica e la firma finale dell'agent.
 */

const KEY_TYPE = 'ssh-ed25519';
const BEGIN = '-----BEGIN SSH SIGNATURE-----';
const END = '-----END SSH SIGNATURE-----';
const encoder = new TextEncoder();

/** @param {Uint8Array[]} parts */
function concat(...parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** @param {Uint8Array | string} data */
function sshField(data) {
  const body = typeof data === 'string' ? encoder.encode(data) : data;
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, body.length, false);
  return concat(len, body);
}

/** @param {Uint8Array} bytes */
function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

/** @param {string} b64 */
function fromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** @param {string} b64url */
function fromBase64Url(b64url) {
  const pad = '='.repeat((4 - (b64url.length % 4)) % 4);
  return fromBase64(b64url.replace(/-/g, '+').replace(/_/g, '/') + pad);
}

/** @param {Uint8Array} rawPub32 */
async function publicKeyMeta(rawPub32) {
  if (rawPub32.length !== 32) throw new Error('Chiave pubblica Ed25519 non valida');
  const blobBytes = concat(sshField(KEY_TYPE), sshField(rawPub32));
  const keyBlob = toBase64(blobBytes);
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', blobBytes));
  const fp = `SHA256:${toBase64(digest).replace(/=+$/, '')}`;
  return { blobBytes, keyBlob, publicKeyLine: `${KEY_TYPE} ${keyBlob} proxpulse-firma`, fingerprint: fp };
}

/** Verifica se il browser corrente supporta Ed25519 nativo via WebCrypto (Chrome 113+, Edge, Safari 17+, Firefox 129+). */
export async function isBrowserEd25519Supported() {
  try {
    if (!globalThis.crypto?.subtle) return false;
    const pair = /** @type {CryptoKeyPair} */ (
      await globalThis.crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
    );
    return Boolean(pair?.privateKey && pair?.publicKey);
  } catch {
    return false;
  }
}

/**
 * Genera una coppia Ed25519 interamente in locale (RAM del browser).
 * Restituisce la riga chiave pubblica, l'impronta SHA256, l'oggetto JSON `.ppkey` da scaricare
 * e la CryptoKey privata pronta per firmare subito l'agent della versione corrente.
 */
export async function generateBrowserSigningKey() {
  const pair = /** @type {CryptoKeyPair} */ (
    await globalThis.crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  );
  const jwk = await globalThis.crypto.subtle.exportKey('jwk', pair.privateKey);
  if (!jwk.x || !jwk.d) throw new Error('Esportazione chiave Ed25519 non riuscita');
  const meta = await publicKeyMeta(fromBase64Url(jwk.x));
  const keyFile = {
    type: 'proxpulse-ed25519-key',
    version: 1,
    createdAt: new Date().toISOString(),
    fingerprint: meta.fingerprint,
    publicKey: meta.publicKeyLine,
    jwk: { kty: 'OKP', crv: 'Ed25519', x: jwk.x, d: jwk.d },
  };
  return {
    ...meta,
    privateKey: pair.privateKey,
    keyFile,
    keyFileText: `${JSON.stringify(keyFile, null, 2)}\n`,
  };
}

/**
 * Legge e valida un file `.ppkey` caricato dall'amministratore.
 * L'impronta e il keyBlob vengono ricalcolati crittograficamente da `jwk.x`.
 * @param {string} text
 */
export async function parseBrowserKeyFile(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(
      'File non valido: seleziona il file proxpulse-chiave-firma.ppkey scaricato in precedenza.',
    );
  }
  const jwk = raw?.jwk;
  if (
    raw?.type !== 'proxpulse-ed25519-key' ||
    jwk?.kty !== 'OKP' ||
    jwk?.crv !== 'Ed25519' ||
    typeof jwk?.x !== 'string' ||
    typeof jwk?.d !== 'string'
  ) {
    throw new Error('Formato chiave non riconosciuto: serve un file .ppkey generato da ProxPulse.');
  }
  const meta = await publicKeyMeta(fromBase64Url(jwk.x));
  const privateKey = await globalThis.crypto.subtle.importKey(
    'jwk',
    { kty: 'OKP', crv: 'Ed25519', x: jwk.x, d: jwk.d },
    { name: 'Ed25519' },
    false,
    ['sign'],
  );
  return { ...meta, privateKey };
}

/**
 * Firma `messageBytes` nel formato esatto OpenSSH SSHSIG v1 (sha512 + Ed25519),
 * accettato sia dal server ProxPulse sia da `ssh-keygen -Y verify` sui nodi Proxmox.
 * @param {Uint8Array} messageBytes
 * @param {{ privateKey: CryptoKey, blobBytes: Uint8Array, namespace?: string }} opts
 */
export async function signSshSig(messageBytes, { privateKey, blobBytes, namespace = 'proxpulse-agent' }) {
  const hash = new Uint8Array(
    await globalThis.crypto.subtle.digest('SHA-512', /** @type {BufferSource} */ (messageBytes)),
  );
  const signedPayload = concat(
    encoder.encode('SSHSIG'),
    sshField(namespace),
    sshField(''),
    sshField('sha512'),
    sshField(hash),
  );
  const rawSig = new Uint8Array(await globalThis.crypto.subtle.sign('Ed25519', privateKey, signedPayload));
  const sigInner = concat(sshField(KEY_TYPE), sshField(rawSig));
  const version = new Uint8Array([0, 0, 0, 1]);
  const fullBlob = concat(
    encoder.encode('SSHSIG'),
    version,
    sshField(blobBytes),
    sshField(namespace),
    sshField(''),
    sshField('sha512'),
    sshField(sigInner),
  );
  const b64 = toBase64(fullBlob);
  const wrapped = b64.match(/.{1,70}/g)?.join('\n') || b64;
  return `${BEGIN}\n${wrapped}\n${END}\n`;
}

/** Calcola l'impronta SHA-256 esadecimale di uno script (per eventuale verifica a vista). */
export async function sha256Hex(/** @type {Uint8Array} */ bytes) {
  const digest = new Uint8Array(
    await globalThis.crypto.subtle.digest('SHA-256', /** @type {BufferSource} */ (bytes)),
  );
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}
