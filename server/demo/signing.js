import crypto from 'node:crypto';
import { field } from '../security/sshsig.js';

/**
 * Chiave di firma usa e getta per la demo: crea firme nello stesso formato di `ssh-keygen -Y sign`,
 * così la pagina Agent si può provare senza una chiave vera. In produzione ProxPulse non firma mai:
 * la chiave privata sta solo sul computer di chi lo amministra.
 */
export function demoSigner() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const raw = Buffer.from(String(publicKey.export({ format: 'jwk' }).x), 'base64url');
  const blob = Buffer.concat([field('ssh-ed25519'), field(raw)]);
  return {
    /** Parte AAAA… della chiave pubblica. */
    key: blob.toString('base64'),
    /** Firma di `message` per lo scopo `namespace`, come testo del file .sig. */
    sign(message, namespace) {
      const hash = crypto.createHash('sha512').update(message).digest();
      const signed = Buffer.concat([
        Buffer.from('SSHSIG'),
        field(namespace),
        field(''),
        field('sha512'),
        field(hash),
      ]);
      const signature = Buffer.concat([field('ssh-ed25519'), field(crypto.sign(null, signed, privateKey))]);
      const version = Buffer.alloc(4);
      version.writeUInt32BE(1);
      const body = Buffer.concat([
        Buffer.from('SSHSIG'),
        version,
        field(blob),
        field(namespace),
        field(''),
        field('sha512'),
        field(signature),
      ]).toString('base64');
      return `-----BEGIN SSH SIGNATURE-----\n${body.match(/.{1,70}/g).join('\n')}\n-----END SSH SIGNATURE-----\n`;
    },
  };
}
