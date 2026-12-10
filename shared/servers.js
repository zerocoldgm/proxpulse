// @ts-check
/** Regole sui server condivise da server e interfaccia. */

/**
 * Nome completo per avvisi, notifiche e pagine che mostrano server di sedi diverse: "Milano · Cluster".
 * @param {{ name: string, site?: string }} s
 */
export const fullName = (s) => (s.site ? `${s.site} · ${s.name}` : s.name);
