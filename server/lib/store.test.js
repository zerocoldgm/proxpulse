import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore, StoreError } from './store.js';

/** Un archivio su una cartella nuova, con due funzioni per leggere e scrivere i file a mano. */
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-store-'));
  return {
    dir,
    store: createStore({ dir }),
    onDisk: (name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')),
    write: (name, text) => fs.writeFileSync(path.join(dir, name), text),
  };
}

test('documento nuovo: contenuto iniziale, salvato con la versione del formato', () => {
  const { dir, store, onDisk } = setup();
  const doc = store.document({ file: 'nuovo.json', version: 2, initial: () => ({ a: 1 }) });
  assert.deepEqual(doc.get(), { a: 1 });
  assert.equal(fs.existsSync(path.join(dir, 'nuovo.json')), false, 'niente scritture inutili');
  doc.set({ a: 2 });
  assert.deepEqual(onDisk('nuovo.json'), { version: 2, data: { a: 2 } });
  doc.reset();
  assert.deepEqual(doc.get(), { a: 2 }, 'riletto dal disco');
});

test('file di una versione precedente: migrato, salvato nel nuovo formato, originale conservato', () => {
  const { store, onDisk, write } = setup();
  write('vecchio.json', JSON.stringify([{ name: 'x' }]));
  const doc = store.document({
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
  const { dir, store, onDisk } = setup();
  const doc = store.document({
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
  let flushed = false;
  store.onFlush(() => (flushed = true));
  store.flush(); // all'arresto non si perde nulla
  assert.equal(onDisk('mappa.json').data.length, 3);
  assert.equal(flushed, true, 'anche gli altri dati (storico) vengono salvati');
});

test('file danneggiato o di una versione più recente: avvio fermato, file intatto', () => {
  const { dir, store, onDisk, write } = setup();
  write('rotto.json', '{"version":1,"data":[{"id":');
  write('futuro.json', JSON.stringify({ version: 9, data: {} }));
  const rotto = store.document({ file: 'rotto.json', initial: () => [] });
  store.document({ file: 'futuro.json', initial: () => ({}) });
  const errors = store.open();
  assert.equal(errors.length, 2);
  assert.match(errors[0], /rotto\.json: file danneggiato/);
  assert.match(errors[1], /futuro\.json: creato da una versione più recente/);
  assert.equal(fs.readFileSync(path.join(dir, 'rotto.json'), 'utf8'), '{"version":1,"data":[{"id":');
  assert.throws(() => rotto.get(), StoreError);
  // il ripristino da backup sostituisce il contenuto senza doverlo leggere
  rotto.set([{ id: 1 }]);
  assert.deepEqual(onDisk('rotto.json').data, [{ id: 1 }]);
  assert.throws(() => store.document({ file: 'rotto.json', initial: () => [] }), /due volte/);
});

test('due archivi sulla stessa cartella non condividono nulla in memoria', () => {
  const { dir, store } = setup();
  const other = createStore({ dir });
  const a = store.document({ file: 'x.json', initial: () => ({ n: 0 }) });
  const b = other.document({ file: 'x.json', initial: () => ({ n: 0 }) });
  a.set({ n: 1 });
  assert.deepEqual(b.get(), { n: 1 }, 'b legge dal disco quello che ha scritto a');
  a.set({ n: 2 });
  assert.deepEqual(b.get(), { n: 1 }, 'ma non vede la memoria di a');
});

test('salvataggio rimandato non riuscito (es. disco pieno): segnalato, senza fermare ProxPulse', async (t) => {
  const { dir, onDisk } = setup();
  // la "cartella" dei dati è un file: ogni scrittura fallisce
  const blocked = path.join(dir, 'non-una-cartella');
  fs.writeFileSync(blocked, '');
  const errors = t.mock.method(console, 'error', () => {});
  const doc = createStore({ dir: blocked }).document({ file: 'd.json', initial: () => ({}), delayMs: 5 });
  doc.set({ a: 1 });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(errors.mock.callCount(), 1);
  assert.match(errors.mock.calls[0].arguments[0], /Salvataggio di d\.json non riuscito/);
  assert.throws(() => doc.flush(), 'il dato resta da salvare: il prossimo tentativo ci riprova');
  assert.deepEqual(fs.readdirSync(dir), ['non-una-cartella'], 'nessun file temporaneo lasciato');
  assert.throws(() => onDisk('d.json'));
});
