// @ts-check
import net from 'node:net';

/** Indirizzo senza il prefisso degli IPv4 visti come IPv6 (::ffff:1.2.3.4) né la zona (%eth0). */
const plain = (/** @type {unknown} */ ip) =>
  String(ip || '')
    .replace(/^::ffff:(?=\d+\.)/i, '')
    .split('%')[0];

const family = (/** @type {string} */ addr) => (net.isIPv4(addr) ? 'ipv4' : net.isIPv6(addr) ? 'ipv6' : null);

/**
 * Indirizzi e reti da cui il pannello è raggiungibile, es. "203.0.113.7, 2001:db8:1::/64".
 * Elenco vuoto = nessun limite (null). Una voce non valida è un errore: l'avvio si ferma invece di
 * lasciare il pannello aperto a tutti, o chiuso a tutti, per un errore di battitura.
 * @param {string | undefined} raw
 * @returns {{ entries: string[], allows: (ip: unknown) => boolean } | null}
 */
export function parseAllowList(raw) {
  const entries = String(raw || '')
    .split(/[\s,;]+/)
    .filter(Boolean);
  if (!entries.length) return null;

  const list = new net.BlockList();
  for (const entry of entries) {
    const [addr, prefix, ...rest] = entry.split('/');
    const type = family(addr);
    const max = type === 'ipv4' ? 32 : 128;
    const bits = prefix === undefined ? max : /^\d+$/.test(prefix) ? Number(prefix) : NaN;
    if (!type || rest.length || !(bits <= max))
      throw new Error(
        `ADMIN_ALLOW_IPS: "${entry}" non è un indirizzo IP o una rete (es. 203.0.113.7 oppure 203.0.113.0/24)`,
      );
    list.addSubnet(addr, bits, type);
  }
  return {
    entries,
    allows(ip) {
      const addr = plain(ip);
      const type = family(addr);
      return type !== null && list.check(addr, type);
    },
  };
}

/**
 * Lascia passare solo gli indirizzi ammessi (tutti, se non c'è un elenco). Agli altri risponde 403
 * dicendo solo da quale indirizzo arrivano: chi ha cambiato indirizzo sa cosa aggiungere all'elenco,
 * chi curiosa non vede né il login né l'interfaccia.
 * @param {ReturnType<typeof parseAllowList>} allow
 * @returns {import('express').RequestHandler}
 */
export function onlyFrom(allow) {
  return (req, res, next) => {
    if (!allow || allow.allows(req.ip)) return next();
    const error = `Accesso non consentito dall'indirizzo ${plain(req.ip) || 'sconosciuto'}.`;
    res.status(403).setHeader('Cache-Control', 'no-store');
    if (req.path.startsWith('/api/')) res.json({ error });
    else res.type('text/plain; charset=utf-8').send(`${error}\n`);
  };
}
