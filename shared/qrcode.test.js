import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeQr, formatBitsM, versionBits } from './qrcode.js';

test('QR code rispetta codici BCH ufficiali, finder pattern e dimensioni per otpauth e link sblocco', () => {
  // Valori BCH ufficiali ISO/IEC 18004: Format EC-M mask 0 = 0x5412, Version 7 = 0x07c94
  assert.equal(formatBitsM(0), 0x5412);
  assert.equal(formatBitsM(1), 0x5125);
  assert.equal(versionBits(7), 0x07c94);
  assert.equal(versionBits(8), 0x085bc);

  // URI otpauth standard (~92 caratteri)
  const otp = encodeQr(
    'otpauth://totp/ProxPulse:admin?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=ProxPulse&algorithm=SHA1&digits=6&period=30',
  );
  assert.equal(otp.size, otp.version * 4 + 17);
  // Finder pattern in alto a sinistra: 7x7 con cornice scura e nucleo 3x3 scuro
  assert.equal(otp.modules[0][0], true);
  assert.equal(otp.modules[1][1], false);
  assert.equal(otp.modules[3][3], true);
  assert.equal(otp.modules[0][7], false); // separatore bianco
  // Dark module obbligatorio a (4*version + 9, 8)
  assert.equal(otp.modules[otp.size - 8][8], true);

  // Versione 7 (117+ byte): verifica che gli alignment pattern 5x5 su riga/colonna 6 ((6,22) e (22,6)) siano intatti
  assert.equal(otp.version, 7);
  for (const [ar, ac] of [
    [6, 22],
    [22, 6],
    [22, 22],
    [38, 38],
  ]) {
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const expectedDark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
        assert.equal(
          otp.modules[ar + dr][ac + dc],
          expectedDark,
          `Alignment pattern corrotto a (${ar + dr},${ac + dc}) per centro (${ar},${ac})`,
        );
      }
    }
  }

  // Link di sblocco mobile tipico
  const unlock = encodeQr(`https://proxpulse.azienda.it/sblocco/${'A'.repeat(43)}`);
  assert.ok(unlock.version >= 4 && unlock.version <= 9);
  assert.equal(unlock.modules.length, unlock.size);
});
