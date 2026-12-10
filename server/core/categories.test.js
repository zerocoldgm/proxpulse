import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CATEGORY_LABEL } from '../../shared/labels.js';

/** Categorie usate dal server: `add(gravità, 'categoria', …)` in health.js e `category: '…'` altrove. */
function usedCategories() {
  const found = new Set();
  const health = fs.readFileSync(new URL('./health.js', import.meta.url), 'utf8');
  for (const m of health.matchAll(/\badd\(\s*[^,()]+,\s*'([a-z]+)'/g)) found.add(m[1]);
  const dirs = ['../core/', '../agent/', '../routes/'];
  for (const dir of dirs) {
    const url = new URL(dir, import.meta.url);
    for (const f of fs.readdirSync(url).filter((n) => n.endsWith('.js') && !n.endsWith('.test.js'))) {
      const src = fs.readFileSync(new URL(f, url), 'utf8');
      for (const m of src.matchAll(/\bcategory: '([a-z]+)'/g)) found.add(m[1]);
    }
  }
  return found;
}

test('ogni categoria di problema ha la sua etichetta nell’interfaccia', () => {
  const used = usedCategories();
  assert.ok(used.size >= 8, `trovate solo ${[...used].join(', ')}`);
  for (const c of used) assert.ok(CATEGORY_LABEL[c], `manca l'etichetta per la categoria "${c}"`);
});
