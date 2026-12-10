#!/usr/bin/env node
/**
 * Indirizzi ammessi al pannello da riga di comando (usato da deploy/install-vps.sh), a ProxPulse fermo:
 * la domanda della prima installazione, e la strada per rientrare dal server se si resta fuori.
 * Sono gli stessi indirizzi della pagina Sicurezza, dove poi si possono cambiare.
 *
 *   node server/cli/panel-access.js add 203.0.113.7,203.0.113.0/24   aggiunge indirizzi o reti
 *   node server/cli/panel-access.js clear                            toglie il limite
 *   node server/cli/panel-access.js show                             stampa gli indirizzi ammessi
 */
import { AccessError } from '../core/access.js';
import { createServices } from '../services.js';

const [command, list = ''] = process.argv.slice(2);

function main() {
  const { access, store } = createServices();
  const { fixed, entries } = access.describe();
  if (command === 'add' && list) access.setEntries([...entries, ...list.split(',')]);
  else if (command === 'clear') access.setEntries([]);
  else if (command === 'show') return console.log([...fixed, ...entries].join(', '));
  else {
    console.error('Uso: panel-access.js add INDIRIZZI | clear | show');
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
