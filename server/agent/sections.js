import { text } from '../lib/clean.js';

/**
 * Il report dell'agent è testo diviso in sezioni:
 *   ===PP:meta===            chiave=valore
 *   ===PP:api /nodes===      JSON restituito da pvesh / proxmox-backup-debug
 *   ===PP:storcli_ctrl===    output dei tool RAID
 * Restituisce una Map (mai un oggetto: i nomi arrivano dall'esterno).
 */
const HEADER = /^===PP:([a-z0-9_]{1,40})(?: ([A-Za-z0-9_./:-]{1,200}))?===$/gm;
const MAX_SECTIONS = 500;

export function splitSections(report) {
  const out = new Map();
  const marks = [...report.matchAll(HEADER)].slice(0, MAX_SECTIONS);
  marks.forEach((m, i) => {
    const start = m.index + m[0].length + 1;
    const end = i + 1 < marks.length ? marks[i + 1].index : report.length;
    const key = m[2] ? `${m[1]} ${m[2]}` : m[1];
    out.set(key, report.slice(start, end).trimEnd());
  });
  return out;
}

export function parseKeyValues(txt = '') {
  const out = new Map();
  for (const line of txt.split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) out.set(line.slice(0, i).trim(), text(line.slice(i + 1)));
  }
  return out;
}
