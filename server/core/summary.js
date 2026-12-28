import { certStatus, diskProblems, hwDriveStatus, poolStatus } from '../../shared/health.js';

/**
 * Totali per la panoramica: server, nodi, dischi (Proxmox + RAID hardware), RAID (ZFS + hardware), guest.
 * Un pool o un array conta tra i problemi con le stesse regole delle altre pagine (shared/health.js).
 */
export function summarize(snaps, thresholds) {
  const s = {
    servers: { total: snaps.length, online: 0, offline: 0, warning: 0, critical: 0 },
    nodes: { total: 0, online: 0 },
    disks: { total: 0, ok: 0, failed: 0, unknown: 0, worn: 0, warn: 0 },
    pools: { total: 0, ok: 0, degraded: 0 },
    raid: { total: 0, ok: 0, problems: 0, hw: 0 },
    certs: { total: 0, ok: 0, warning: 0, critical: 0, expiring: 0 },
    guests: { vmRunning: 0, vmTotal: 0, ctRunning: 0, ctTotal: 0 },
  };
  for (const x of snaps) {
    if (x.reachable) s.servers.online++;
    else if (x.status === 'offline') s.servers.offline++;
    if (x.status === 'warning') s.servers.warning++;
    if (x.status === 'critical') s.servers.critical++;

    s.nodes.total += x.nodes.length;
    s.nodes.online += x.nodes.filter((n) => n.online).length;

    for (const d of x.disks) {
      s.disks.total++;
      const problems = diskProblems(d, thresholds);
      if (problems.some((p) => p.severity === 'critical')) s.disks.failed++;
      else if (problems.length) {
        s.disks.warn++;
        if (d.health === 'PASSED') s.disks.ok++;
        else s.disks.unknown++;
      } else if (d.health === 'PASSED') s.disks.ok++;
      else s.disks.unknown++;
      if (problems.some((p) => p.kind === 'worn')) s.disks.worn++;
    }
    for (const p of x.pools) {
      s.pools.total++;
      if (poolStatus(p) === 'ok') s.pools.ok++;
      else s.pools.degraded++;
    }
    for (const h of x.hwraid || []) {
      for (const d of h.drives) {
        s.disks.total++;
        const st = hwDriveStatus(d, thresholds);
        if (st === 'critical') s.disks.failed++;
        else if (st === 'warning') {
          s.disks.warn++;
          s.disks.ok++;
        } else s.disks.ok++;
      }
      for (const a of h.arrays) {
        s.raid.hw++;
        if (a.health === 'ok') s.raid.ok++;
        else s.raid.problems++;
      }
    }
    for (const c of x.certs || []) {
      s.certs.total++;
      const st = certStatus(c, thresholds);
      if (st === 'critical') {
        s.certs.critical++;
        s.certs.expiring++;
      } else if (st === 'warning') {
        s.certs.warning++;
        s.certs.expiring++;
      } else {
        s.certs.ok++;
      }
    }
    if (x.guests) for (const k of Object.keys(s.guests)) s.guests[k] += x.guests[k];
  }
  s.raid.total = s.pools.total + s.raid.hw;
  s.raid.ok += s.pools.ok;
  s.raid.problems += s.pools.degraded;
  return s;
}
