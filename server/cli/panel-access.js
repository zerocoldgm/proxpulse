#!/usr/bin/env node
/**
 * Indirizzi ammessi al pannello da riga di comando (usato da deploy/install-vps.sh), a ProxPulse fermo:
 * la domanda della prima installazione, e la strada per rientrare dal server se si resta fuori.
 * Sono gli stessi indirizzi della pagina Sicurezza, dove poi si possono cambiare.
 *
 *   node server/cli/panel-access.js add 203.0.113.7,203.0.113.0/24 [--label Ufficio]
 *   node server/cli/panel-access.js clear
 *   node server/cli/panel-access.js show
 */
import { AccessError } from '../core/access.js';
import { createServices } from '../services.js';

const args = process.argv.slice(2);
const command = args[0];
const list = args[1] || '';
const labelIdx = args.indexOf('--label');
const label = labelIdx >= 0 ? args[labelIdx + 1] || '' : '';

function main() {
  const { access, store } = createServices();
  const { fixed, items } = access.describe();
  const current = items
    .filter((x) => !x.fixed)
    .map(({ ip, label: l, expiresAt }) => ({ ip, label: l, expiresAt }));
  if (command === 'add' && list) {
    const added = list
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((ip) => ({ ip, label, expiresAt: null }));
    access.setEntries([...current, ...added]);
  } else if (command === 'clear') access.setEntries([]);
  else if (command === 'show') return console.log([...fixed, ...current.map((x) => x.ip)].join(', '));
  else {
    console.error('Uso: panel-access.js add INDIRIZZI [--label NOME] | clear | show');
    process.exit(2);
  }
  store.flush();
}

try {
  main();
} catch (err) {
  console.error(err instanceof AccessError ? err.message : `Errore: ${err.message}`);
  process.exit(1);
}
