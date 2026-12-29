import crypto from 'node:crypto';

/**
 * Modalità manutenzione:
 *  1) Una tantum (per 30m..7g su un server o una sede)
 *  2) Finestre ricorrenti programmate (es. ogni domenica 02:00-05:00 su una sede o tutta la flotta)
 * Gli avvisi restano sempre visibili nel pannello; le notifiche vengono silenziate durante la finestra.
 */
const KEY = 'maintenance';
const SCHEDULES_KEY = 'maintenanceSchedules';
const TZ = 'Europe/Rome';
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const MAX_MINUTES = 7 * 24 * 60;
const MAX_SCHEDULES = 30;

function parseMin(hhmm) {
  const m = HHMM_RE.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

const ROME_PARTS_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ,
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const WD_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function romeWeekdayAndMin(nowMs) {
  const parts = ROME_PARTS_FMT.formatToParts(new Date(nowMs));
  let wd = '';
  let hh = 0;
  let mm = 0;
  for (const p of parts) {
    if (p.type === 'weekday') wd = p.value;
    else if (p.type === 'hour') hh = Number(p.value) % 24;
    else if (p.type === 'minute') mm = Number(p.value);
  }
  return {
    weekday: WD_MAP[wd] ?? new Date(nowMs).getDay(),
    minute: hh * 60 + mm,
  };
}

/** Verifica se una singola finestra ricorrente è attiva all'istante `nowMs` (fuso Europe/Rome). */
export function isScheduleActiveAt(sched, nowMs = Date.now()) {
  if (!sched || sched.enabled === false) return false;
  const start = parseMin(sched.from);
  const end = parseMin(sched.to);
  if (start === null || end === null || start === end) return false;
  const days = Array.isArray(sched.days) ? sched.days : [];
  if (!days.length) return false;
  const { weekday, minute } = romeWeekdayAndMin(nowMs);
  if (start < end) {
    return days.includes(weekday) && minute >= start && minute < end;
  }
  // finestra a cavallo della mezzanotte (es. 23:00 → 03:00)
  if (minute >= start && days.includes(weekday)) return true;
  const prevDay = (weekday + 6) % 7;
  return minute < end && days.includes(prevDay);
}

export function createMaintenance({ settings, servers = null }) {
  function active(now = Date.now()) {
    const all = settings.get(KEY) || {};
    const out = {};
    for (const [id, m] of Object.entries(all)) if (new Date(m.until).getTime() > now) out[id] = m;
    return out;
  }

  function listSchedules() {
    const raw = settings.get(SCHEDULES_KEY);
    return Array.isArray(raw) ? raw : [];
  }

  function matchesServer(sched, serverId) {
    if (sched.scope === 'all') return true;
    if (sched.scope === 'server') return sched.target === serverId;
    if (sched.scope === 'site') {
      const srv = servers?.getServer?.(serverId);
      return Boolean(srv?.site && srv.site.toLowerCase() === String(sched.target || '').toLowerCase());
    }
    return false;
  }

  function activeScheduleFor(serverId, now = Date.now()) {
    for (const sc of listSchedules()) {
      if (matchesServer(sc, serverId) && isScheduleActiveAt(sc, now)) return sc;
    }
    return null;
  }

  function normalizeSchedule(input) {
    const scope = ['all', 'site', 'server'].includes(input?.scope) ? input.scope : 'all';
    const target =
      scope === 'all'
        ? ''
        : String(input?.target || '')
            .trim()
            .slice(0, 80);
    if (scope !== 'all' && !target) throw new Error('Seleziona una sede o un server');
    const days = [...new Set((Array.isArray(input?.days) ? input.days : []).map(Number))]
      .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      .sort((a, b) => a - b);
    if (!days.length) throw new Error('Seleziona almeno un giorno della settimana');
    const from = String(input?.from || '').trim();
    const to = String(input?.to || '').trim();
    if (!HHMM_RE.test(from) || !HHMM_RE.test(to) || from === to)
      throw new Error('Inserisci orari validi nel formato HH:MM (inizio diverso da fine)');
    const label =
      String(input?.label || '')
        .trim()
        .slice(0, 60) || 'Manutenzione programmata';
    return {
      id:
        typeof input?.id === 'string' && input.id.trim() ? input.id.trim().slice(0, 64) : crypto.randomUUID(),
      label,
      scope,
      target,
      days,
      from,
      to,
      enabled: input?.enabled !== false,
    };
  }

  function addSchedule(input) {
    const current = listSchedules();
    if (current.length >= MAX_SCHEDULES)
      throw new Error(`Limite di ${MAX_SCHEDULES} finestre ricorrenti raggiunto`);
    const entry = normalizeSchedule(input);
    settings.set(SCHEDULES_KEY, [...current, entry]);
    return entry;
  }

  /** Valida un elenco di finestre ricorrenti senza scrivere su disco. */
  function validateSchedules(list) {
    if (!Array.isArray(list)) throw new Error('Finestre di manutenzione ricorrenti non valide');
    return list.slice(0, MAX_SCHEDULES).map(normalizeSchedule);
  }

  /** Sostituisce l'elenco completo delle finestre ricorrenti (usato dal ripristino backup v2). */
  function replaceSchedules(list) {
    const next = validateSchedules(list);
    settings.set(SCHEDULES_KEY, next.length ? next : null);
    return next;
  }

  function removeSchedule(id) {
    const current = listSchedules();
    const next = current.filter((x) => x.id !== id);
    if (next.length === current.length) return false;
    settings.set(SCHEDULES_KEY, next.length ? next : null);
    return true;
  }

  /** Aggiorna il nome sede nelle finestre ricorrenti quando una sede viene rinominata. */
  function renameSite(from, to) {
    const src = String(from || '')
      .trim()
      .toLowerCase();
    const dst = String(to || '').trim();
    if (!src || !dst) return;
    const current = listSchedules();
    let changed = false;
    const next = current.map((sc) => {
      if (sc.scope === 'site' && String(sc.target || '').toLowerCase() === src) {
        changed = true;
        return { ...sc, target: dst };
      }
      return sc;
    });
    if (changed) settings.set(SCHEDULES_KEY, next);
  }

  return {
    /** Sedi in manutenzione una-tantum adesso: { serverId: { until, startedAt } } */
    getMaintenance: () => active(),

    inMaintenance: (serverId, now = Date.now()) =>
      Boolean(active(now)[serverId] || activeScheduleFor(serverId, now)),

    activeScheduleFor,
    listSchedules,
    addSchedule,
    validateSchedules,
    replaceSchedules,
    removeSchedule,
    renameSite,

    startMaintenance(serverId, minutes, now = new Date()) {
      const m = Number(minutes);
      if (!Number.isInteger(m) || m < 1 || m > MAX_MINUTES)
        throw new Error('Durata non valida (massimo 7 giorni)');
      const entry = {
        startedAt: now.toISOString(),
        until: new Date(now.getTime() + m * 60 * 1000).toISOString(),
      };
      settings.set(KEY, { ...active(now.getTime()), [serverId]: entry });
      return entry;
    },

    endMaintenance(serverId) {
      const raw = settings.get(KEY);
      if (!raw || !(serverId in raw)) return;
      const next = active();
      delete next[serverId];
      settings.set(KEY, Object.keys(next).length ? next : null);
    },
  };
}
