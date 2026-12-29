// @ts-check

/**
 * Gestione centralizzata del fuso orario di ProxPulse (`APP_TIMEZONE`, predefinito `Europe/Rome`).
 * Tutte le formattazioni data/ora, fasce silenziose notturne, finestre di manutenzione ricorrenti
 * e digest settimanali usano questo modulo invece di duplicare costanti sparse.
 */

const DEFAULT_TZ = 'Europe/Rome';
const WD_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Valida un nome IANA (es. `Europe/Rome`, `UTC`, `America/New_York`). */
export function validateTimeZone(raw) {
  const tz = String(raw || '').trim() || DEFAULT_TZ;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return tz;
  } catch {
    throw new Error(`APP_TIMEZONE="${raw}" non valido: usa un fuso IANA valido (es. Europe/Rome, UTC)`);
  }
}

/** Restituisce il fuso orario configurato al momento (ricade su Europe/Rome se non impostato). */
export function appTimeZone() {
  const raw = (process.env.APP_TIMEZONE || '').trim();
  if (!raw) return DEFAULT_TZ;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: raw });
    return raw;
  } catch {
    return DEFAULT_TZ;
  }
}

/** @type {Map<string, Intl.DateTimeFormat>} */
const clockFmtCache = new Map();

function clockFormatter(tz) {
  let fmt = clockFmtCache.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    clockFmtCache.set(tz, fmt);
  }
  return fmt;
}

/** Formatta data e ora leggibili in italiano nel fuso orario configurato. */
export function formatLocalDateTime(isoOrMs, tz = appTimeZone()) {
  return new Date(isoOrMs).toLocaleString('it-IT', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: tz,
  });
}

/**
 * Restituisce componenti data/ora locali (giorno settimana 0=Dom..6=Sab, ora, minuto, minuti da mezzanotte).
 * @param {Date | number} [now]
 * @param {string} [tz]
 */
export function localClockParts(now = new Date(), tz = appTimeZone()) {
  const date = now instanceof Date ? now : new Date(now);
  const parts = clockFormatter(tz).formatToParts(date);
  let year = '';
  let month = '';
  let day = '';
  let wd = '';
  let hour = 0;
  let minute = 0;
  for (const p of parts) {
    if (p.type === 'year') year = p.value;
    else if (p.type === 'month') month = p.value;
    else if (p.type === 'day') day = p.value;
    else if (p.type === 'weekday') wd = p.value;
    else if (p.type === 'hour') hour = Number(p.value) % 24;
    else if (p.type === 'minute') minute = Number(p.value);
  }
  return {
    year,
    month,
    day,
    weekday: WD_MAP[wd] ?? date.getDay(),
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
    dateTag: `${year}-${month}-${day}`,
  };
}
