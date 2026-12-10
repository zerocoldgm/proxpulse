// @ts-check
/**
 * Tipi dei dati scambiati tra server e interfaccia, solo per il controllo dei tipi
 * (`npm run typecheck`): si usano con `@typedef {import('…/shared/types.js').Server} Server`.
 */

/** @typedef {import('./severity.js').Severity} Severity */

/**
 * Server come salvato in servers.json (senza segreti in chiaro).
 * @typedef {object} Server
 * @property {string} id
 * @property {string} name
 * @property {string} [site]          sede: più server con la stessa sede sono raggruppati
 * @property {'pve' | 'pbs'} type     Proxmox VE o Proxmox Backup Server
 * @property {'api' | 'agent'} mode   interrogato da ProxPulse oppure dati inviati dall'agent
 * @property {string} [host]
 * @property {number} [port]
 * @property {boolean} [enabled]
 * @property {number[]} [backupIgnore]  VM/CT escluse dal controllo dei backup
 */

/**
 * Problema rilevato su un server (vedi server/core/health.js).
 * @typedef {object} Issue
 * @property {'info' | 'warning' | 'critical' | 'offline'} severity
 * @property {string} category        chiave di CATEGORY_LABEL
 * @property {string} message
 * @property {string} [node]          nodo interessato, se il problema riguarda un nodo
 * @property {string} [id]            identificativo stabile, se il messaggio può cambiare
 * @property {boolean} [unverified]   dato non confermato (es. raccolta parziale)
 */

/**
 * Server come lo vede l'interfaccia (/api/overview): configurazione e ultimo stato.
 * @typedef {Server & { status: Severity, issues: Issue[], pending?: boolean, reachable?: boolean }} ServerView
 */

export {};
