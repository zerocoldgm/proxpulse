// @ts-check
import { certProblems } from '../../../shared/health.js';

/** Certificati TLS dei nodi in scadenza o scaduti. */
export function evaluateCerts(snapshot, t, add) {
  for (const c of snapshot.certs || []) {
    const where = { node: c.node, target: c.filename };
    for (const p of certProblems(c, t)) {
      if (p.kind === 'expired') {
        const agoDays = Math.max(0, Math.abs(p.daysLeft));
        add(
          'critical',
          'cert',
          `Certificato TLS su ${c.node} SCADUTO${agoDays > 0 ? ` da ${agoDays} ${agoDays === 1 ? 'giorno' : 'giorni'}` : ''} (${c.filename})`,
          { ...where, id: `tls-cert|${c.node}` },
        );
      } else {
        const left = Math.max(0, p.daysLeft);
        add(
          p.severity,
          'cert',
          `Certificato TLS su ${c.node} in scadenza tra ${left} ${left === 1 ? 'giorno' : 'giorni'} (${c.filename})`,
          { ...where, id: `tls-cert|${c.node}` },
        );
      }
    }
  }
}
