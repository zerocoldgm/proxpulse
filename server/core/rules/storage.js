// @ts-check
import { storageProblems } from '../../../shared/health.js';

/** Metadata LVM-Thin, storage/datastore e previsioni di riempimento. */
export function evaluateStorage(snapshot, t, add) {
  for (const tPool of snapshot.lvmThin || []) {
    const label = `${tPool.vg}/${tPool.lv}`;
    if (typeof tPool.metaPct === 'number') {
      if (tPool.metaPct >= 92) {
        add(
          'critical',
          'storage',
          `Metadata LVM-Thin ${label} su ${tPool.node} al ${tPool.metaPct}%: rischio blocco immediato delle VM!`,
          { node: tPool.node, target: label, id: `lvm-meta|${tPool.node}|${label}` },
        );
      } else if (tPool.metaPct >= 80) {
        add(
          'warning',
          'storage',
          `Metadata LVM-Thin ${label} su ${tPool.node} al ${tPool.metaPct}%: espandi il pool prima del blocco VM`,
          { node: tPool.node, target: label, id: `lvm-meta|${tPool.node}|${label}` },
        );
      }
    }
  }

  for (const s of snapshot.storages || []) {
    const where = { node: s.node, target: s.name };
    for (const p of storageProblems(s, t)) {
      if (p.kind === 'error') add(p.severity, 'storage', `Datastore ${s.name}: ${s.error}`, where);
      else if (p.kind === 'inactive')
        add(p.severity, 'storage', `Storage ${s.name} non attivo su ${s.node}`, where);
      else add(p.severity, 'storage', `Storage ${s.name} pieno al ${p.pct.toFixed(0)}%`, where);
    }
  }

  if (snapshot.profile !== 'essential') {
    for (const f of snapshot.forecasts || []) {
      if (f.alert) {
        add(
          'warning',
          'storage',
          `${f.label} si riempirà in circa ${f.daysToFull} giorni (al ritmo attuale)`,
          { node: f.node, target: f.name, id: `forecast|${f.key}` },
        );
      }
    }
  }
}
