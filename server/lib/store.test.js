import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-store-'));
process.env.DATA_DIR = dir;
process.env.APP_SECRET = 'f'.repeat(64);

const { config } = await import('../config.js');
const store = await import('./store.js');

const onDisk = (name) => JSON.parse(fs.readFileSync(path.join(config.dataDir, name), 'utf8'));
const write = (name, text) => fs.writeFileSync(path.join(config.dataDir, name), text);

test('documento nuovo: contenuto iniziale, salvato con la versione del formato', () => {
  const doc = store.defineDocument({ file: 'nuovo.json', version: 2, initial: () => ({ a: 1 }) });
  assert.deepEqual(doc.get(), { a: 1 });
  assert.equal(fs.existsSync(path.join(dir, 'nuovo.json')), false, 'niente scritture inutili');
  doc.set({ a: 2 });
  assert.deepEqual(onDisk('nuovo.json'), { version: 2, data: { a: 2 } });
  doc.reset();
  assert.deepEqual(doc.get(), { a: 2 }, 'riletto dal disco');
});

test('file di una versione precedente: migrato, salvato nel nuovo formato, originale conservato', () => {
  write('vecchio.json', JSON.stringify([{ name: 'x' }]));
  const doc = store.defineDocument({
    file: 'vecchio.json',
    version: 2,
    initial: () => [],
    migrate: {
      1: (list) => list.map((s) => ({ mode: 'api', ...s })),
      2: (list) => list.map((s) => ({ ...s, site: 'Milano' })),
    },
  });
  assert.deepEqual(doc.get(), [{ mode: 'api', name: 'x', site: 'Milano' }]);
  assert.deepEqual(onDisk('vecchio.json'), {
    version: 2,
    data: [{ mode: 'api', name: 'x', site: 'Milano' }],
  });
  assert.deepEqual(onDisk('vecchio.json.v0.bak'), [{ name: 'x' }]);
  // da versione 1: solo la migrazione mancante
  write('vecchio.json', JSON.stringify({ version: 1, data: [{ name: 'y', mode: 'agent' }] }));
  doc.reset();
  assert.deepEqual(doc.get(), [{ name: 'y', mode: 'agent', site: 'Milano' }]);
});

test('formato in memoria diverso da quello su disco (Map) e scritture raggruppate', async () => {
  const doc = store.defineDocument({
    file: 'mappa.json',
    delayMs: 20,
    initial: () => [],
    decode: (list) => new Map(list),
    encode: (map) => [...map],
  });
  doc.get().set('k', 1);
  doc.changed();
  doc.get().set('j', 2);
  doc.changed();
  assert.equal(fs.existsSync(path.join(dir, 'mappa.json')), false, 'ancora in attesa');
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(onDisk('mappa.json').data, [
    ['k', 1],
    ['j', 2],
  ]);
  doc.get().set('z', 3);
  doc.changed();
  store.flushDocuments(); // all'arresto non si perde nulla
  assert.equal(onDisk('mappa.json').data.length, 3);
});

test('file danneggiato o di una versione più recente: avvio fermato, file intatto', () => {
  write('rotto.json', '{"version":1,"data":[{"id":');
  write('futuro.json', JSON.stringify({ version: 9, data: {} }));
  const rotto = store.defineDocument({ file: 'rotto.json', initial: () => [] });
  store.defineDocument({ file: 'futuro.json', initial: () => ({}) });
  const errors = store.openDocuments();
  assert.equal(errors.length, 2);
  assert.match(errors[0], /rotto\.json: file danneggiato/);
  assert.match(errors[1], /futuro\.json: creato da una versione più recente/);
  assert.equal(fs.readFileSync(path.join(dir, 'rotto.json'), 'utf8'), '{"version":1,"data":[{"id":');
  assert.throws(() => rotto.get(), store.StoreError);
  // il ripristino da backup sostituisce il contenuto senza doverlo leggere
  rotto.set([{ id: 1 }]);
  assert.deepEqual(onDisk('rotto.json').data, [{ id: 1 }]);
  assert.throws(() => store.defineDocument({ file: 'rotto.json', initial: () => [] }), /due volte/);
});
