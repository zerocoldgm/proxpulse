import { ApiError } from '../collectors/api-client.js';

/**
 * Espone i dati inviati dagli agent con la stessa interfaccia del client HTTPS (get(path)),
 * così i collector PVE/PBS funzionano identici nelle due modalità.
 * Con più nodi (cluster) i dati vengono uniti: per ogni percorso vince il report più recente.
 */
export function createReportApi(reports) {
  const byPath = new Map();
  const sorted = [...reports].sort((a, b) => new Date(b.receivedAt) - new Date(a.receivedAt));
  for (const r of sorted) {
    for (const [p, v] of Object.entries(r.api || {})) if (!byPath.has(p)) byPath.set(p, v);
  }
  return {
    async get(apiPath) {
      const v = byPath.get(apiPath);
      if (!v) {
        const node = apiPath.match(/^\/nodes\/([^/]+)\//)?.[1];
        throw new ApiError(
          node
            ? `agent non installato sul nodo ${decodeURIComponent(node)}`
            : `dato non inviato dall'agent (${apiPath})`,
          404,
        );
      }
      if (v.error) throw new ApiError(v.error, 500);
      return v.data;
    },
  };
}
