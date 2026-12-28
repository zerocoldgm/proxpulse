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
 * @property {'full' | 'essential'} [profile]  controlli attivi: completo o solo online, dischi e RAID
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

/**
 * Agent di un nodo (pagina Agent): `missing` = nodo del cluster senza agent, `stale` = non invia
 * più dati, `outdated` = versione precedente a quella distribuita da questo ProxPulse.
 * @typedef {object} AgentNode
 * @property {string} node
 * @property {'ok' | 'outdated' | 'stale' | 'missing'} state
 * @property {number | null} agentVersion
 * @property {string | null} receivedAt   ultimo invio
 * @property {string} system              versione di Proxmox dichiarata dal nodo
 * @property {boolean} [off]              nodo senza agent che risulta spento: per ora non si può installare
 * @property {'on' | 'off' | 'other-key'} [remote]  aggiornamento dal pannello: attivo, non attivo, o attivo
 *                                        con una chiave diversa da quella impostata nel pannello
 * @property {string} [updateError]      perché il nodo ha rifiutato l'ultimo aggiornamento proposto
 * @property {string[]} [missingTools]   tool controller RAID consigliati ma non installati sul nodo
 * @property {number | null} [runMs]     tempo di esecuzione dell'agent sul nodo in millisecondi
 * @property {number | null} [load1]     carico medio a 1 minuto rilevato sul nodo
 * @property {boolean} [loadShed]        true se il salvavita carico ha saltato le sonde lente
 * @property {boolean} [isolated]        true se la unit systemd ha isolamento completo attivo
 */

/**
 * Agent di un server. `updateFrom`: nodo da cui `proxpulse-agent update` sistema tutto il server;
 * `needsCommand`: c'è qualcosa da sistemare e serve il comando completo di installazione;
 * `canUpdate`: almeno un nodo si può aggiornare dal pannello; `updateRequestedAt`: richiesta in corso.
 * @typedef {Server & { nodes: AgentNode[], updateFrom: string | null, needsCommand: boolean,
 *   canUpdate: boolean, updateRequestedAt: string | null }} AgentServer
 */

/**
 * Chiave con cui firmi gli aggiornamenti dell'agent e stato della firma della versione attuale.
 * @typedef {{ key: string | null, fingerprint: string | null, version: number, signed: boolean,
 *   signedAt: string | null }} AgentSigning
 */

/** @typedef {{ latest: number, signing: AgentSigning, servers: AgentServer[] }} AgentFleet  risposta di /api/agents */

export {};
