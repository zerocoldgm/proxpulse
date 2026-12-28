import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Cifratura dei segreti salvati (token, password SMTP, …) con AES-256-GCM.
 * La chiave deriva da APP_SECRET o, se non è impostato, da <cartella dati>/secret.key
 * (generata al primo utilizzo).
 */
export function createCrypto({ dataDir, secret = '' }) {
  let key;

  function loadKey() {
    if (key) return key;
    let value = secret;
    if (!value) {
      const file = path.join(dataDir, 'secret.key');
      if (fs.existsSync(file)) {
        value = fs.readFileSync(file, 'utf8').trim();
      } else {
        fs.mkdirSync(dataDir, { recursive: true });
        value = crypto.randomBytes(32).toString('hex');
        fs.writeFileSync(file, value, { mode: 0o600 });
      }
    }
    key = crypto.createHash('sha256').update(value).digest();
    return key;
  }

  return {
    encrypt(plain) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', loadKey(), iv);
      const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
      return [
        'v1',
        iv.toString('base64'),
        cipher.getAuthTag().toString('base64'),
        data.toString('base64'),
      ].join(':');
    },

    decrypt(payload) {
      const parts = String(payload).split(':');
      if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Formato segreto non supportato');
      const ivBuf = Buffer.from(parts[1], 'base64');
      const tagBuf = Buffer.from(parts[2], 'base64');
      if (ivBuf.length !== 12 || tagBuf.length !== 16) throw new Error('Parametri segreto non validi');
      const decipher = crypto.createDecipheriv('aes-256-gcm', loadKey(), ivBuf, { authTagLength: 16 });
      decipher.setAuthTag(tagBuf);
      return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64')), decipher.final()]).toString(
        'utf8',
      );
    },
  };
}
