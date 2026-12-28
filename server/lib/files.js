// @ts-check
import fs from 'node:fs';
import path from 'node:path';

let tmpSeq = 0;

/**
 * Scrittura atomica: file temporaneo unico, fsync, poi rename. Né un crash né un'interruzione di corrente
 * lasciano un file JSON a metà: resta il vecchio contenuto oppure c'è il nuovo, completo.
 */
export function writeJsonAtomic(file, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${++tmpSeq}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'w', mode);
    try {
      fs.writeSync(fd, JSON.stringify(data));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true }); // niente file temporanei lasciati in giro (es. disco pieno)
    } catch {
      /* ignore */
    }
    throw err;
  }
}
