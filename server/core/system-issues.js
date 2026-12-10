import { getSetting, setSetting } from './settings.js';
import { trackIssues } from './alerts.js';

/**
 * Problemi di ProxPulse stesso (backup automatico non riuscito, copia esterna fallita):
 * compaiono tra gli avvisi e vengono notificati come quelli delle sedi.
 * Sono salvati su disco e ripresi a ogni ciclo di controllo (vedi poller.pollAll).
 */
const KEY = 'systemIssues';
export const SYSTEM = { id: 'proxpulse', name: 'ProxPulse' };

/** Imposta (o con `null` cancella) un problema identificato da `id`. */
export function setSystemIssue(id, issue) {
  const all = { ...(getSetting(KEY) || {}) };
  if (issue) all[id] = { severity: 'warning', category: 'proxpulse', link: '/backup', ...issue, id };
  else delete all[id];
  setSetting(KEY, Object.keys(all).length ? all : null);
}

export const getSystemIssues = () => Object.values(getSetting(KEY) || {});

/** Confronta i problemi di ProxPulse con quelli noti e restituisce gli eventi da notificare. */
export const trackSystemIssues = () => trackIssues(SYSTEM, getSystemIssues());
