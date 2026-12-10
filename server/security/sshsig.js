// @ts-check
import crypto from 'node:crypto';

/**
 * Firme nel formato di OpenSSH (`ssh-keygen -Y sign`, protocollo SSHSIG) con chiavi Ed25519.
 * Qui si controllano soltanto: per firmare serve la chiave privata, che non arriva mai su questo server.
 */

const KEY_TYPE = 'ssh-ed25519';
const BEGIN = '-----BEGIN SSH SIGNATURE-----';
const END = '-----END SSH SIGNATURE-----';
const HASHES = ['sha512', 'sha256'];

/** Campo "string" del formato SSH: lunghezza su 4 byte, poi i dati. */
export const field = (/** @type {Buffer | string} */ data) => {
  const body = Buffer.from(data);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  return Buffer.concat([length, body]);
};

/** Legge i campi uno dopo l'altro; un dato troncato lancia un errore. */
function reader(/** @type {Buffer} */ buf) {
  let at = 0;
  const take = (/** @type {number} */ n) => {
    if (at + n > buf.length) throw new Error('dati troncati');
    at += n;
    return buf.subarray(at - n, at);
  };
  return {
    bytes: take,
    uint32: () => take(4).readUInt32BE(),
    string: () => take(take(4).readUInt32BE()),
    done: () => at === buf.length,
  };
}

/** Chiave pubblica Ed25519 (32 byte) dentro il suo formato SSH, o null se non è di quel tipo. */
function ed25519Key(/** @type {Buffer} */ blob) {
  try {
    const r = reader(blob);
    const type = r.string().toString();
    const key = r.string();
    return type === KEY_TYPE && key.length === 32 && r.done() ? key : null;
  } catch {
    return null;
  }
}

/**
 * Chiave pubblica come la stampa `ssh-keygen` ("ssh-ed25519 AAAA… commento") o solo la parte AAAA….
 * Restituisce la parte AAAA… oppure null se non è una chiave Ed25519.
 * @param {unknown} text
 */
export function parsePublicKey(text) {
  if (typeof text !== 'string') return null;
  const words = text.trim().split(/\s+/);
  const blob = words[0] === KEY_TYPE ? words[1] : words.length === 1 ? words[0] : null;
  if (!blob || !/^[A-Za-z0-9+/]{68}$/.test(blob)) return null;
  return ed25519Key(Buffer.from(blob, 'base64')) ? blob : null;
}

/** Impronta della chiave come la mostra `ssh-keygen -lf chiave.pub`. */
export const fingerprint = (/** @type {string} */ keyBlob) =>
  `SHA256:${crypto.createHash('sha256').update(Buffer.from(keyBlob, 'base64')).digest('base64').replace(/=+$/, '')}`;

/**
 * Firma riscritta nella forma standard (righe di 70 caratteri, a capo Unix), o null se il testo
 * non contiene una firma: incollata da un terminale può avere spazi o a capo diversi.
 * @param {unknown} text
 */
export function normalizeSignature(text) {
  if (typeof text !== 'string') return null;
  const body = text.split(BEGIN)[1]?.split(END)[0]?.replace(/\s+/g, '');
  if (!body || !/^[A-Za-z0-9+/]+=*$/.test(body) || body.length > 4000) return null;
  return `${BEGIN}\n${body.match(/.{1,70}/g)?.join('\n')}\n${END}\n`;
}

/**
 * Vero se `signature` è la firma di `message` fatta con la chiave `keyBlob` per lo scopo `namespace`.
 * @param {{ signature: string, message: Buffer, keyBlob: string, namespace: string }} args
 */
export function verifySignature({ signature, message, keyBlob, namespace }) {
  try {
    const armored = normalizeSignature(signature);
    if (!armored) return false;
    const r = reader(Buffer.from(armored.split('\n').slice(1, -2).join(''), 'base64'));
    if (r.bytes(6).toString() !== 'SSHSIG' || r.uint32() !== 1) return false;
    const publicKey = r.string();
    const signedFor = r.string();
    const reserved = r.string();
    const hash = r.string().toString();
    const sig = reader(r.string());
    if (!r.done() || signedFor.toString() !== namespace || !HASHES.includes(hash)) return false;
    // la firma deve essere fatta proprio con la chiave attesa, non con una qualsiasi dichiarata nel file
    if (!publicKey.equals(Buffer.from(keyBlob, 'base64'))) return false;
    const raw = ed25519Key(publicKey);
    if (!raw || sig.string().toString() !== KEY_TYPE) return false;
    const signed = Buffer.concat([
      Buffer.from('SSHSIG'),
      field(signedFor),
      field(reserved),
      field(hash),
      field(crypto.createHash(hash).update(message).digest()),
    ]);
    const key = crypto.createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') },
      format: 'jwk',
    });
    return crypto.verify(null, signed, key, sig.string());
  } catch {
    return false;
  }
}
