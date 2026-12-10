import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { hashPassword, verifyPassword, isPasswordHash, passwordProblems } from './password.js';
import { clientKey, createFailureLimiter, createThrottle } from './rate-limit.js';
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

test('tentativi contati per indirizzo IPv4 e per rete /64 con IPv6', () => {
  assert.equal(clientKey('203.0.113.7'), '203.0.113.7');
  assert.equal(clientKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(clientKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), clientKey('2001:0db8:0001:0002::1'));
  assert.notEqual(clientKey('2001:db8:1:2::1'), clientKey('2001:db8:1:3::1'));
});

test('impostazione numerica non valida: ProxPulse non parte e dice quale', () => {
  const run = (env) =>
    spawnSync(process.execPath, ['-e', "import('./server/config.js')"], {
      env: { PATH: process.env.PATH, ...env },
      encoding: 'utf8',
    });
  assert.equal(run({ STORAGE_WARN_PCT: '85' }).status, 0);
  const bad = run({ STORAGE_WARN_PCT: 'ottanta' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /STORAGE_WARN_PCT="ottanta" non valido/);
  assert.match(run({ POLL_INTERVAL: '-5' }).stderr, /POLL_INTERVAL/);
});
