import { getSetting, setSetting } from './settings.js';

/**
 * Modalità manutenzione: per il tempo scelto le notifiche di una sede sono silenziate
 * (gli avvisi restano visibili nel pannello). Alla fine, i problemi nati durante la manutenzione
 * e ancora presenti vengono notificati normalmente (vedi alerts.releaseMaintenance).
 */
const KEY = 'maintenance';
export const MAX_MINUTES = 7 * 24 * 60;

function active(now = Date.now()) {
  const all = getSetting(KEY) || {};
  const out = {};
  for (const [id, m] of Object.entries(all)) if (new Date(m.until).getTime() > now) out[id] = m;
  return out;
}

/** Sedi in manutenzione adesso: { serverId: { until, startedAt } } */
export const getMaintenance = () => active();

export const inMaintenance = (serverId, now = Date.now()) => Boolean(active(now)[serverId]);

export function startMaintenance(serverId, minutes, now = new Date()) {
  const m = Number(minutes);
  if (!Number.isInteger(m) || m < 1 || m > MAX_MINUTES)
    throw new Error('Durata non valida (massimo 7 giorni)');
  const entry = {
    startedAt: now.toISOString(),
    until: new Date(now.getTime() + m * 60 * 1000).toISOString(),
  };
  setSetting(KEY, { ...active(now.getTime()), [serverId]: entry });
  return entry;
}

export function endMaintenance(serverId) {
  const next = active();
  delete next[serverId];
  setSetting(KEY, Object.keys(next).length ? next : null);
}
