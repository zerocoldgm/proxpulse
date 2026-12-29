// @ts-check
import { fillStatus, poolProblems, usedPct } from '../../../shared/health.js';

/** Pool ZFS (salute, vdev, errori I/O, resilver, capacità) e Ceph. */
export function evaluateRaid(snapshot, t, add) {
  for (const p of snapshot.pools || []) {
    const where = { node: p.node, target: p.name };
    for (const problem of poolProblems(p)) {
      const b = problem.device;
      if (problem.kind === 'health') {
        const state = p.health === 'DEGRADED' ? 'DEGRADATO: ridondanza persa' : `in stato ${p.health}`;
        add(problem.severity, 'raid', `Pool ZFS ${p.name} ${state}`, where);
      } else if (problem.kind === 'device') {
        add(
          problem.severity,
          'raid',
          `Disco ${b.name} nel pool ${p.name}: ${b.state}${b.msg ? ` (${b.msg})` : ''}`,
          { ...where, id: `zfs|${p.node}|${p.name}|${b.name}|${b.state}` },
        );
      } else if (problem.kind === 'io') {
        add(
          problem.severity,
          'raid',
          `Errori I/O sul disco ${b.name} nel pool ${p.name} (read ${b.read}, write ${b.write}, cksum ${b.cksum})`,
          { ...where, id: `zfs-err|${p.node}|${p.name}|${b.name}` },
        );
      } else if (problem.kind === 'resilver') {
        add('warning', 'raid', `Pool ZFS ${p.name}: ricostruzione (resilver) in corso`, {
          ...where,
          id: `zfs-resilver|${p.node}|${p.name}`,
        });
      } else add(problem.severity, 'raid', `Pool ${p.name}: ${p.errors}`, where);
    }
    const cap = usedPct(p.alloc, p.size);
    const fill = fillStatus(cap, t);
    if (fill !== 'ok') add(fill, 'storage', `Pool ${p.name} pieno al ${cap.toFixed(0)}%`, where);
  }

  if (snapshot.ceph && snapshot.ceph.health !== 'HEALTH_OK') {
    add(
      snapshot.ceph.health === 'HEALTH_ERR' ? 'critical' : 'warning',
      'raid',
      `Ceph: ${snapshot.ceph.health}${snapshot.ceph.checks.length ? ` (${snapshot.ceph.checks.join(', ')})` : ''}`,
    );
  }
}
