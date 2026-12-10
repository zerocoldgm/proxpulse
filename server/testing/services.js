import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config as envConfig } from '../config.js';
import { createServices } from '../services.js';

/**
 * Servizi di ProxPulse su una cartella dati nuova e vuota, per i test: ogni chiamata è
 * un'installazione a sé, quindi i test non si influenzano e possono girare in parallelo.
 * Per default niente periodo di attesa degli avvisi all'avvio (startedAt: 0).
 *
 * `thresholds` e `backup` modificano solo le voci indicate, `settings` altre voci della configurazione
 * (es. trustProxy, allowIps); le altre opzioni vanno a createServices.
 */
export function testServices({
  dataDir,
  appSecret,
  thresholds = {},
  backup = {},
  settings = {},
  ...options
} = {}) {
  const config = {
    ...envConfig,
    dataDir: dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'pp-test-')),
    appSecret: appSecret || crypto.randomBytes(32).toString('hex'),
    publicUrl: '',
    thresholds: { ...envConfig.thresholds, ...thresholds },
    backup: { ...envConfig.backup, ...backup },
    ...settings,
  };
  return createServices({ config, startedAt: 0, ...options });
}
