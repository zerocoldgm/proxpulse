// @ts-check

const normSite = (site) =>
  String(site || '')
    .trim()
    .toLowerCase();

/**
 * Individua le sedi in cui TUTTI i server monitorati (almeno 2) sono offline nello stesso momento:
 * sintomo tipico di linea internet / fibra / VPN della sede assente, non di singoli server guasti.
 *
 * @param {Array<Record<string, any>>} snaps
 * @returns {Array<{ site: string, count: number, serverIds: string[], serverNames: string[] }>}
 */
export function detectSiteOutages(snaps) {
  /** @type {Map<string, { site: string, items: Array<Record<string, any>> }>} */
  const bySite = new Map();
  for (const s of snaps || []) {
    if (!s || s.enabled === false || s.status === 'disabled' || s.pending || s.awaitingAgent) continue;
    const key = normSite(s.site);
    if (!key) continue;
    let bucket = bySite.get(key);
    if (!bucket) {
      bucket = { site: String(s.site).trim(), items: [] };
      bySite.set(key, bucket);
    }
    bucket.items.push(s);
  }

  const outages = [];
  for (const { site, items } of bySite.values()) {
    if (items.length < 2) continue;
    if (items.every((x) => !x.reachable && x.status === 'offline')) {
      outages.push({
        site,
        count: items.length,
        serverIds: items.map((x) => x.id),
        serverNames: items.map((x) => x.name),
      });
    }
  }
  return outages;
}

/**
 * Anti-tempesta di notifiche: quando 2 o più server della stessa sede vanno offline (o tornano online)
 * nello stesso ciclo di controllo, li raggruppa in un unico evento leggibile di sede invece di
 * inviare N allarmi "Server offline" separati.
 *
 * @param {Array<Record<string, any>>} events
 * @param {{ siteOutages?: Array<{ site: string, count: number, serverIds: string[], serverNames: string[] }> }} [opts]
 * @returns {Array<Record<string, any>>}
 */
export function correlateOutageEvents(events, { siteOutages = [] } = {}) {
  if (!Array.isArray(events) || events.length < 2) return events || [];

  const activeOutageSites = new Set(siteOutages.map((o) => normSite(o.site)));
  /** @type {Map<string, Array<{ idx: number, ev: Record<string, any> }>>} */
  const groups = new Map();

  for (let idx = 0; idx < events.length; idx++) {
    const ev = events[idx];
    if (!ev || ev.id !== 'offline' || !ev.site) continue;
    const siteKey = normSite(ev.site);
    if (!siteKey) continue;
    const kindBucket = ev.kind === 'resolved' ? 'resolved' : ev.kind === 'reminder' ? 'reminder' : 'open';
    const gKey = `${kindBucket}|${siteKey}`;
    let list = groups.get(gKey);
    if (!list) {
      list = [];
      groups.set(gKey, list);
    }
    list.push({ idx, ev });
  }

  /** @type {Set<number>} */
  const consumed = new Set();
  /** @type {Array<Record<string, any>>} */
  const synthesized = [];

  for (const [gKey, entries] of groups.entries()) {
    if (entries.length < 2) continue;
    const [kindBucket, siteKey] = gKey.split('|');
    // Per "open" / "reminder": se conosciamo gli outage attivi e la sede è solo parzialmente offline
    // lasciamo comunque correlare se sono >= 2 server della stessa sede (oppure tutta la sede)
    const siteName = String(entries[0].ev.site).trim();
    const isWholeSite = activeOutageSites.has(siteKey);
    for (const { idx } of entries) consumed.add(idx);

    const names = entries.map((x) => x.ev.server || x.ev.serverId).filter(Boolean);
    const shortNames =
      names.slice(0, 4).join(', ') + (names.length > 4 ? ` e altri ${names.length - 4}` : '');
    const firstSeen = entries
      .map((x) => x.ev.firstSeen || x.ev.at)
      .filter(Boolean)
      .sort()[0];
    const at = entries
      .map((x) => x.ev.at)
      .filter(Boolean)
      .sort()
      .at(-1);

    const message =
      kindBucket === 'resolved'
        ? `Connessione sede ${siteName} ripristinata: ${entries.length} server di nuovo online (${shortNames})`
        : isWholeSite
          ? `Connessione sede ${siteName} assente: tutti i ${entries.length} server non raggiungibili (${shortNames})`
          : `Interruzione multipla nella sede ${siteName}: ${entries.length} server offline insieme (${shortNames})`;

    synthesized.push({
      kind: kindBucket,
      severity: 'offline',
      category: 'site',
      id: `site-outage|${siteKey}`,
      site: siteName,
      tags: [...new Set(entries.flatMap((x) => (Array.isArray(x.ev.tags) ? x.ev.tags : [])))],
      server: `Sede ${siteName}`,
      serverId: null,
      correlatedCount: entries.length,
      correlatedServers: names,
      message,
      firstSeen: firstSeen || at || new Date().toISOString(),
      at: at || new Date().toISOString(),
    });
  }

  if (!consumed.size) return events;
  const out = [];
  for (let i = 0; i < events.length; i++) {
    if (!consumed.has(i)) out.push(events[i]);
  }
  out.push(...synthesized);
  return out;
}
