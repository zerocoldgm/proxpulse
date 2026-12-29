import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fingerprint, normalizeSignature, parsePublicKey, verifySignature } from './sshsig.js';
import { demoSigner } from '../demo/signing.js';
import {
  generateBrowserSigningKey,
  parseBrowserKeyFile,
  signSshSig,
} from '../../web/src/lib/sshsig-browser.js';

// Le firme vere le fa ssh-keygen, come sul computer di chi amministra ProxPulse.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-sig-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const NAMESPACE = 'proxpulse-agent';

function keyPair(name, type = 'ed25519') {
  const file = path.join(dir, name);
  execFileSync('ssh-keygen', ['-q', '-t', type, '-N', '', '-C', name, '-f', file]);
  return { file, publicLine: fs.readFileSync(`${file}.pub`, 'utf8') };
}
function sign(key, message, namespace = NAMESPACE) {
  const target = path.join(dir, `messaggio-${Math.random().toString(36).slice(2)}`);
  fs.writeFileSync(target, message);
  execFileSync('ssh-keygen', ['-Y', 'sign', '-f', key.file, '-n', namespace, target], { stdio: 'ignore' });
  return fs.readFileSync(`${target}.sig`, 'utf8');
}

test('chiave pubblica: si accetta la riga del file .pub, solo Ed25519', () => {
  const key = keyPair('firma');
  const blob = parsePublicKey(key.publicLine);
  assert.match(blob, /^AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}$/);
  assert.equal(parsePublicKey(blob), blob, 'anche solo la parte AAAA…');
  assert.equal(parsePublicKey(`  ${key.publicLine.trim()}  \r\n`), blob);
  // stessa impronta che mostra ssh-keygen: si può confrontare a occhio
  assert.ok(
    execFileSync('ssh-keygen', ['-lf', `${key.file}.pub`], { encoding: 'utf8' }).includes(fingerprint(blob)),
  );

  assert.equal(parsePublicKey(keyPair('rsa', 'rsa').publicLine), null);
  for (const bad of ['', 'ssh-ed25519', 'ssh-ed25519 AAAA', `${blob}; id`, `ssh-rsa ${blob}`, null, 42, {}])
    assert.equal(parsePublicKey(bad), null);
  // lunga giusta ma non è una chiave Ed25519
  assert.equal(parsePublicKey('A'.repeat(68)), null);
});

test('firma: vale solo per quel file, quella chiave e quello scopo', () => {
  const key = keyPair('mia');
  const other = keyPair('altra');
  const keyBlob = parsePublicKey(key.publicLine);
  const message = Buffer.from('#!/usr/bin/env bash\nAGENT_VERSION=7\n');
  const signature = sign(key, message);
  const check = (change = {}) =>
    verifySignature({ signature, message, keyBlob, namespace: NAMESPACE, ...change });

  assert.equal(check(), true);
  assert.equal(check({ message: Buffer.from('#!/usr/bin/env bash\nAGENT_VERSION=8\n') }), false);
  assert.equal(check({ keyBlob: parsePublicKey(other.publicLine) }), false);
  assert.equal(check({ signature: sign(other, message) }), false, 'firma valida, ma di un’altra chiave');
  assert.equal(check({ signature: sign(key, message, 'git') }), false, 'firma fatta per un altro scopo');
  assert.equal(check({ namespace: 'git' }), false);

  // incollata da un terminale: a capo di Windows, spazi, testo attorno
  const pasted = `PS C:\\> cat firma.sig\r\n${signature.replace(/\n/g, '\r\n   ')}\r\nPS C:\\>`;
  assert.equal(check({ signature: pasted }), true);
  assert.equal(normalizeSignature(pasted), signature);

  for (const bad of ['', 'ciao', signature.replace(/[A-Za-z]/, '!'), signature.slice(0, 120), null])
    assert.equal(check({ signature: bad }), false);
  const body = signature.split('\n').slice(1, -2).join('');
  const broken = Buffer.from(body, 'base64');
  broken[broken.length - 1] ^= 1;
  const tampered = `-----BEGIN SSH SIGNATURE-----\n${broken.toString('base64')}\n-----END SSH SIGNATURE-----`;
  assert.equal(check({ signature: tampered }), false);
});

test('la firma della demo ha lo stesso formato: la accetta anche ssh-keygen', () => {
  const signer = demoSigner();
  const message = Buffer.from('contenuto di prova\n');
  const signature = signer.sign(message, NAMESPACE);
  assert.equal(verifySignature({ signature, message, keyBlob: signer.key, namespace: NAMESPACE }), true);

  const signers = path.join(dir, 'signers');
  const sigFile = path.join(dir, 'demo.sig');
  fs.writeFileSync(signers, `proxpulse ssh-ed25519 ${signer.key}\n`);
  fs.writeFileSync(sigFile, signature);
  const verify = ['-Y', 'verify', '-f', signers, '-I', 'proxpulse', '-n', NAMESPACE, '-s', sigFile];
  assert.match(
    execFileSync('ssh-keygen', verify, { input: message, encoding: 'utf8' }),
    /Good "proxpulse-agent" signature/,
  );
  assert.throws(() => execFileSync('ssh-keygen', verify, { input: 'altro contenuto\n', stdio: 'pipe' }));
});

test('firma Ed25519 generata nel browser (sshsig-browser.js): compatibile al 100% con server e ssh-keygen', async () => {
  const gen = await generateBrowserSigningKey();
  const parsedBlob = parsePublicKey(gen.publicKeyLine);
  assert.equal(parsedBlob, gen.keyBlob);
  assert.equal(fingerprint(parsedBlob), gen.fingerprint);

  const reloaded = await parseBrowserKeyFile(gen.keyFileText);
  assert.equal(reloaded.keyBlob, gen.keyBlob);
  assert.equal(reloaded.fingerprint, gen.fingerprint);

  const message = Buffer.from('#!/usr/bin/env bash\nAGENT_VERSION=16\necho ok\n');
  const signature = await signSshSig(new Uint8Array(message), {
    privateKey: reloaded.privateKey,
    blobBytes: reloaded.blobBytes,
    namespace: NAMESPACE,
  });

  assert.equal(verifySignature({ signature, message, keyBlob: gen.keyBlob, namespace: NAMESPACE }), true);

  const signers = path.join(dir, 'browser-signers');
  const sigFile = path.join(dir, 'browser.sig');
  fs.writeFileSync(signers, `proxpulse ${gen.publicKeyLine}\n`);
  fs.writeFileSync(sigFile, signature);
  const verify = ['-Y', 'verify', '-f', signers, '-I', 'proxpulse', '-n', NAMESPACE, '-s', sigFile];
  assert.match(
    execFileSync('ssh-keygen', verify, { input: message, encoding: 'utf8' }),
    /Good "proxpulse-agent" signature/,
  );
});
