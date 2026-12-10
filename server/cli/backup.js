#!/usr/bin/env node
/**
 * Backup e ripristino da riga di comando (usato da deploy/backup.sh e deploy/install-vps.sh).
 * La passphrase si passa sulla prima riga dello standard input.
 *
 *   node server/cli/backup.js create  > proxpulse.ppbak
 *   node server/cli/backup.js restore FILE      sostituisce sedi e server e stampa le righe per .env
 */
import fs from 'node:fs';
import { BackupError, openBackup } from '../core/backup.js';
import { createServices } from '../services.js';
import { readStdinLine } from './stdin.js';

const [command, file] = process.argv.slice(2);

async function main() {
  // il ripristino non legge i dati attuali: funziona anche se sono danneggiati
  const { backups, store } = createServices();
  if (command === 'create') {
    process.stdout.write(await backups.createBackup(await readStdinLine()));
    return;
  }
  if (command === 'restore' && file) {
    const backup = await openBackup(fs.readFileSync(file, 'utf8'), await readStdinLine());
    const count = backups.applyBackup(backup);
    store.flush();
    console.error(`Ripristinati ${count} server dal backup del ${backup.createdAt}`);
    for (const [k, v] of Object.entries(backup.env)) console.log(`${k}=${v}`);
    return;
  }
  console.error('Uso: backup.js create | backup.js restore FILE   (passphrase sullo standard input)');
  process.exit(2);
}

main().catch((err) => {
  console.error(err instanceof BackupError ? err.message : `Errore: ${err.message}`);
  process.exit(1);
});
