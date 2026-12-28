// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from './files.js';
import { log } from './log.js';

/**
 * Documenti JSON salvati nella cartella dei dati (servers.json, alerts.json, …), tutti gestiti allo
 * stesso modo:
 *
 * - formato con versione: { "version": N, "data": … }. Un file senza versione (ProxPulse precedente)
 *   è la versione 0; all'apertura le migrazioni lo portano alla versione attuale, il file originale
 *   resta accanto come `<nome>.v<N>.bak` e il nuovo formato viene salvato subito;
 * - un file danneggiato non viene mai sovrascritto: open() all'avvio si ferma con un errore
 *   chiaro invece di ripartire vuoto (es. senza server, con tutti gli agent rifiutati);
 * - scrittura atomica (vedi writeJsonAtomic), subito o raggruppata dopo `delayMs` per i dati che
 *   cambiano spesso; flush() all'arresto scrive tutto ciò che è in sospeso.
 *
 * Ogni archivio (createStore) ha la sua cartella e i suoi documenti: nessuno stato condiviso,
 * per esempio tra due test che girano insieme.
 */

export class StoreError extends Error {}

/** Legge un file JSON: undefined se non esiste, errore se è illeggibile o danneggiato. */
export function readJsonStrict(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    const err = /** @type {NodeJS.ErrnoException} */ (e);
    if (err.code === 'ENOENT') return undefined;
    throw new StoreError(`${path.basename(file)}: impossibile leggerlo (${err.code || err.message})`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new StoreError(`${path.basename(file)}: file danneggiato (JSON non valido)`);
  }
}

const isVersioned = (raw) =>
  raw !== null &&
  typeof raw === 'object' &&
  !Array.isArray(raw) &&
  Number.isInteger(raw.version) &&
  Object.prototype.hasOwnProperty.call(raw, 'data');

/**
 * Archivio dei documenti di una cartella dei dati.
 * @param {{ dir: string }} options
 */
export function createStore({ dir }) {
  /** @type {Map<string, { file: string, get(): any, flush(): void, reset(): void }>} */
  const documents = new Map(); // nome file -> documento
  /** @type {Set<() => void>} */
  const flushers = new Set(); // altri dati da scrivere all'arresto (es. storico delle metriche)

  /**
   * @template T
   * @param {object} spec
   * @param {string} spec.file              nome del file in DATA_DIR
   * @param {number} [spec.version]         versione attuale del formato
   * @param {() => any} spec.initial        contenuto (su disco) quando il file non esiste
   * @param {Record<number, (data: any) => any>} [spec.migrate]  da versione N-1 a N
   * @param {(data: any) => T} [spec.decode]   dal formato su disco a quello in memoria
   * @param {(value: T) => any} [spec.encode]  da quello in memoria al formato su disco
   * @param {number} [spec.delayMs]         0 = scrive subito; altrimenti raggruppa le modifiche
   */
  function document({
    file,
    version = 1,
    initial,
    migrate = {},
    decode = (d) => d,
    encode = (v) => v,
    delayMs = 0,
  }) {
    if (documents.has(file)) throw new Error(`Documento ${file} definito due volte`);
    let value;
    let loaded = false;
    let dirty = false;
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    const fullPath = path.join(dir, file);

    function open() {
      const target = fullPath;
      const raw = readJsonStrict(target);
      if (raw === undefined) return { data: initial(), from: version };
      const from = isVersioned(raw) ? raw.version : 0;
      let data = isVersioned(raw) ? raw.data : raw;
      if (from > version)
        throw new StoreError(
          `${file}: creato da una versione più recente di ProxPulse (formato ${from}, questa legge fino al ${version})`,
        );
      for (let n = from + 1; n <= version; n++) if (migrate[n]) data = migrate[n](data);
      if (from < version) {
        const bak = `${target}.v${from}.bak`;
        if (!fs.existsSync(bak)) fs.copyFileSync(target, bak);
      }
      return { data, from };
    }

    const doc = {
      file,
      /** Contenuto in memoria (letto dal disco la prima volta). */
      get() {
        if (!loaded) {
          const { data, from } = open();
          value = decode(data);
          loaded = true;
          if (from < version) {
            dirty = true;
            doc.flush();
          }
        }
        return value;
      },
      /** Sostituisce il contenuto e lo salva (subito o dopo delayMs). */
      set(next) {
        value = next;
        loaded = true;
        doc.changed();
      },
      /** Da chiamare dopo aver modificato il contenuto restituito da get(). */
      changed() {
        dirty = true;
        if (!delayMs) return doc.flush();
        clearTimeout(timer);
        timer = setTimeout(doc.flushLater, delayMs);
        timer.unref();
      },
      /** Salvataggio rimandato: se fallisce (es. disco pieno) lo segnala e riprova al prossimo cambiamento. */
      flushLater() {
        try {
          doc.flush();
        } catch (err) {
          log.error(`Salvataggio di ${file} non riuscito: ${/** @type {Error} */ (err).message}`);
        }
      },
      flush() {
        clearTimeout(timer);
        timer = undefined;
        if (!dirty || !loaded) return;
        writeJsonAtomic(fullPath, { version, data: encode(value) });
        dirty = false;
      },
      /** Dimentica il contenuto in memoria (verrà riletto dal disco). */
      reset() {
        clearTimeout(timer);
        timer = undefined;
        value = undefined;
        loaded = false;
        dirty = false;
      },
    };
    documents.set(file, doc);
    return doc;
  }

  return {
    dir,
    document,

    /** Altri dati da salvare all'arresto insieme ai documenti. */
    onFlush(/** @type {() => void} */ fn) {
      flushers.add(fn);
    },

    /**
     * All'avvio: apre (e se serve migra) tutti i documenti. Restituisce gli errori: con anche uno
     * solo ProxPulse non deve partire, per non sovrascrivere dati che si possono ancora recuperare.
     */
    open() {
      const errors = [];
      for (const doc of documents.values()) {
        try {
          doc.get();
        } catch (err) {
          errors.push(
            err instanceof StoreError ? err.message : `${doc.file}: ${/** @type {Error} */ (err).message}`,
          );
        }
      }
      return errors;
    },

    flush() {
      /** @type {unknown} */
      let firstErr = null;
      for (const doc of documents.values()) {
        try {
          doc.flush();
        } catch (err) {
          log.error(`Salvataggio di ${doc.file} non riuscito: ${/** @type {Error} */ (err).message}`);
          if (!firstErr) firstErr = err;
        }
      }
      for (const fn of flushers) {
        try {
          fn();
        } catch (err) {
          log.error(`Salvataggio dati ausiliari non riuscito: ${/** @type {Error} */ (err).message}`);
          if (!firstErr) firstErr = err;
        }
      }
      if (firstErr) throw firstErr;
    },

    /** Dimentica tutto ciò che è in memoria: verrà riletto dal disco. */
    reset() {
      for (const doc of documents.values()) doc.reset();
    },
  };
}
