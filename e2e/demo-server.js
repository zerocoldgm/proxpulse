/**
 * ProxPulse in modalità demo su una cartella dati temporanea, per i test dell'interfaccia:
 * ogni esecuzione parte dagli stessi dati simulati e non tocca data/ né data-demo/.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proxpulse-e2e-'));
process.env.DEMO_MODE = '1';
process.env.DATA_DIR = dir;
process.env.HOST = '127.0.0.1';
process.env.PORT ||= '8199';
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

await import('../server/index.js');
