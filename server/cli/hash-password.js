#!/usr/bin/env node
/**
 * Genera l'hash della password di amministratore da mettere in ADMIN_PASSWORD_HASH.
 *   npm run hash-password                  (chiede la password due volte, senza mostrarla)
 *   printf '%s\n' "$PW" | node server/cli/hash-password.js --stdin
 */
import readline from 'node:readline';
import { hashPassword, passwordProblems } from '../security/password.js';
import { config } from '../config.js';

async function readStdin() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data.replace(/\r?\n$/, '');
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => {
      if (s.startsWith(question)) process.stdout.write(question);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

let password;
if (process.argv.includes('--stdin')) {
  password = await readStdin();
} else {
  password = await askHidden('Nuova password: ');
  if ((await askHidden('Ripeti la password: ')) !== password) {
    console.error('Le password non coincidono.');
    process.exit(1);
  }
}

const problems = passwordProblems(password, config.auth.minPasswordLength);
if (problems.length) {
  console.error(`Password troppo debole: servono ${problems.join(', ')}.`);
  process.exit(1);
}
console.log(await hashPassword(password));
