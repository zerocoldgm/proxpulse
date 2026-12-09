import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, isPasswordHash, passwordProblems } from './password.js';
import { createFailureLimiter, createThrottle } from './rate-limit.js';
import { createSessionStore } from './sessions.js';

test('hash scrypt: verifica corretta/errata e formato senza "$"', async () => {
  const h = await hashPassword('Una-Password-Molto-Robusta-42');
  assert.ok(isPasswordHash(h));
  assert.ok(!h.includes('$'));
  assert.equal(await verifyPassword('Una-Password-Molto-Robusta-42', h), true);
  assert.equal(await verifyPassword('una-password-molto-robusta-42', h), false);
  assert.equal(await verifyPassword('x', 'non-un-hash'), false);
});

test('regole password robusta', () => {
  assert.equal(passwordProblems('corta', 16).length, 2);
  assert.equal(passwordProblems('solominuscolelunghissima', 16).length, 1);
  assert.deepEqual(passwordProblems('Corretto-Cavallo-Batteria-9', 16), []);
});

test('blocco dopo troppi tentativi falliti', () => {
  const l = createFailureLimiter({ max: 3, windowMs: 60000, blockMs: 60000 });
  l.fail('ip');
  l.fail('ip');
  assert.equal(l.blockedFor('ip'), 0);
  l.fail('ip');
  assert.ok(l.blockedFor('ip') > 0);
  assert.equal(l.blockedFor('altro-ip'), 0);
  l.reset('ip');
  assert.equal(l.blockedFor('ip'), 0);
});

test('throttle', () => {
  const t = createThrottle(10000);
  assert.equal(t.allow('a'), true);
  assert.equal(t.allow('a'), false);
  assert.equal(t.allow('b'), true);
});

test('sessioni: scadenza per inattività e logout', async () => {
  const s = createSessionStore({ absoluteMs: 60000, idleMs: 30 });
  const id = s.create();
  assert.ok(s.touch(id));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(s.touch(id), null);
  const id2 = s.create();
  s.destroy(id2);
  assert.equal(s.touch(id2), null);
  assert.equal(s.touch('x'.repeat(500)), null);
});
