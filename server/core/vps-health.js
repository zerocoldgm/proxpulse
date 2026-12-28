import fs from 'node:fs';

/**
 * Auto-diagnostica della VPS centrale su cui gira ProxPulse (RAM container, uptime, spazio disco /data).
 * 100% Node nativo (zero comandi shell) e sicuro anche se il filesystem non espone statfs.
 * @param {string} dataDir
 */
export function readVpsHealth(dataDir) {
  const mem = process.memoryUsage();
  let disk = null;
  try {
    if (typeof fs.statfsSync === 'function' && dataDir) {
      const st = fs.statfsSync(dataDir);
      const total = Number(st.blocks) * Number(st.bsize);
      const free = Number(st.bavail) * Number(st.bsize);
      if (Number.isFinite(total) && total > 0 && Number.isFinite(free) && free >= 0) {
        const used = Math.max(0, total - free);
        const usedPct = Math.round((used / total) * 100);
        disk = {
          totalBytes: total,
          freeBytes: free,
          usedBytes: used,
          usedPct,
          status: usedPct >= 95 ? 'critical' : usedPct >= 85 ? 'warning' : 'ok',
        };
      }
    }
  } catch {
    /* statfs non disponibile su questo ambiente */
  }
  return {
    nodeVersion: process.version,
    uptimeSec: Math.round(process.uptime()),
    rssBytes: mem.rss,
    heapUsedBytes: mem.heapUsed,
    disk,
  };
}
