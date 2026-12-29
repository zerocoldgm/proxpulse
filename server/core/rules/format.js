// @ts-check

/** Formatta una data ISO o timestamp ms in italiano (fuso Europe/Rome). */
export const fmtTime = (iso) =>
  new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });

/** Formatta una durata in secondi in ore/giorni leggibili. */
export const ageText = (sec) => {
  const h = Math.round(sec / 3600);
  return h < 48 ? `${h} ore fa` : `${Math.round(h / 24)} giorni fa`;
};

/** Descrizione leggibile dei contatori SMART pre-guasto di un disco. */
export function smartErrorsText(d) {
  const parts = [];
  if (d.reallocated > 0) parts.push(`${d.reallocated} settori riallocati`);
  if (d.pending > 0) parts.push(`${d.pending} settori pendenti`);
  if (d.uncorrectable > 0) parts.push(`${d.uncorrectable} settori non correggibili`);
  if (d.mediaErrors > 0) parts.push(`${d.mediaErrors} errori media NVMe`);
  return parts.join(', ');
}
