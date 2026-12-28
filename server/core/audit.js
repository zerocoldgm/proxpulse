/**
 * Registro persistente di sicurezza (Audit Log) in data/audit.json:
 * traccia accessi, modifiche whitelist IP, sblocchi 4G, 2FA, rigenerazione token e aggiornamenti agent.
 */
const MAX_ENTRIES = 250;

export function createAuditLog({ store }) {
  const doc = store.document({
    file: 'audit.json',
    delayMs: 1000,
    initial: () => [],
  });

  /**
   * @param {{ action: string, detail: string, ip?: string, severity?: 'info' | 'warning' | 'critical' }} entry
   */
  function record({ action, detail, ip = '', severity = 'info' }) {
    const list = doc.get();
    list.unshift({
      at: new Date().toISOString(),
      action: String(action || '').slice(0, 48),
      detail: String(detail || '').slice(0, 240),
      ip: String(ip || '')
        .replace(/^::ffff:/, '')
        .slice(0, 64),
      severity: ['info', 'warning', 'critical'].includes(severity) ? severity : 'info',
    });
    if (list.length > MAX_ENTRIES) list.length = MAX_ENTRIES;
    doc.changed();
  }

  function list(limit = 60) {
    return doc.get().slice(0, Math.max(1, Math.min(MAX_ENTRIES, limit)));
  }

  return { record, list };
}
