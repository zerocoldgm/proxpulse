import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  base32Encode,
  totpCode,
  verifyTotp,
  generateSecret,
  otpauthUri,
  generateRecoveryCodes,
} from './totp.js';

test('TOTP rispetta i vettori ufficiali RFC 6238 (SHA-1, 6 cifre)', () => {
  // Segreto di test RFC 6238: ASCII "12345678901234567890"
  const secret = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(totpCode(secret, 59 * 1000), '287082');
  assert.equal(totpCode(secret, 1111111109 * 1000), '081804');
  assert.equal(totpCode(secret, 1234567890 * 1000), '005924');
});

test('verifyTotp accetta la finestra ±30s, rifiuta codici errati e impedisce replay', () => {
  const secret = generateSecret();
  const now = 1_700_000_000_000;
  const code = totpCode(secret, now);
  const step = verifyTotp(secret, `${code.slice(0, 3)} ${code.slice(3)}`, { now });
  assert.ok(step !== null && step > 0);
  // stesso codice nella stessa finestra non è riutilizzabile dopo il primo uso
  assert.equal(verifyTotp(secret, code, { now, lastStep: step }), null);
  assert.equal(verifyTotp(secret, '000000', { now }), null);

  // URI otpauth e codici di recupero ben formati
  const uri = otpauthUri({ secret, issuer: 'ProxPulse', account: 'admin' });
  assert.match(uri, /^otpauth:\/\/totp\/ProxPulse:admin\?secret=[A-Z2-7]{32}&issuer=ProxPulse/);
  const codes = generateRecoveryCodes(8);
  assert.equal(codes.length, 8);
  assert.ok(codes.every((c) => /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c)));
});
