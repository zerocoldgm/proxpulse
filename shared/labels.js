// @ts-check
/** Etichette in italiano di stati e categorie, uguali nel pannello e nei messaggi. */

/** @type {Record<string, string>} */
export const STATUS_LABEL = {
  ok: 'Operativo',
  warning: 'Attenzione',
  critical: 'Critico',
  offline: 'Offline',
  pending: 'In verifica',
  disabled: 'Disattivato',
};

/** Categorie dei problemi (campo `category`, vedi server/core/health.js). */
/** @type {Record<string, string>} */
export const CATEGORY_LABEL = {
  server: 'Server',
  site: 'Sede',
  node: 'Nodo',
  cluster: 'Cluster',
  disk: 'Disco',
  raid: 'RAID / ZFS',
  storage: 'Storage',
  task: 'Backup / Task',
  collector: 'Raccolta dati',
  hwraid: 'RAID hardware',
  agent: 'Agent RAID',
  proxpulse: 'Backup di ProxPulse',
  backup: 'Backup VM/CT',
  cert: 'Certificato TLS',
  ups: 'UPS / Alimentazione',
  network: 'Rete / Bond / NTP',
  updates: 'Aggiornamenti Proxmox',
  maintenance: 'Manutenzione',
};
