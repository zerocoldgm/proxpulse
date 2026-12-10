// @ts-check
/**
 * Gravità di problemi e stati, unica per server e interfaccia: dal meno al più grave.
 * Vale sia per la gravità di un problema (info, warning, critical, offline) sia per lo stato
 * di un server o di una sede (disabled, ok, pending, warning, critical, offline).
 */

/** @typedef {'disabled' | 'ok' | 'info' | 'pending' | 'warning' | 'critical' | 'offline'} Severity */

/** @type {Record<Severity, number>} */
export const SEVERITY_RANK = {
  disabled: 0,
  ok: 1,
  info: 2,
  pending: 2,
  warning: 3,
  critical: 4,
  offline: 5,
};

/** @param {string | undefined} s */
export const severityRank = (s) => SEVERITY_RANK[/** @type {Severity} */ (s)] ?? 0;

/** Più grave di `b`? */
export const isWorse = (/** @type {string} */ a, /** @type {string} */ b) =>
  severityRank(a) > severityRank(b);

/** Problema da segnalare (attenzione o peggio). */
export const isProblem = (/** @type {string | undefined} */ s) => severityRank(s) >= SEVERITY_RANK.warning;

/**
 * Per Array.sort: dal più grave al meno grave.
 * @param {{ severity?: string, status?: string }} a
 * @param {{ severity?: string, status?: string }} b
 */
export const bySeverity = (a, b) =>
  severityRank(b.severity ?? b.status) - severityRank(a.severity ?? a.status);
