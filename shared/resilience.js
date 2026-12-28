// @ts-check
/**
 * Motore di analisi resilienza, simulatore guasti ("Cosa succede se…?") e verifica Backup 3-2-1.
 * Lavora 100% in memoria sui dati reali già raccolti da ProxPulse — zero impatto sui server Proxmox.
 */

import { deviceStatus, guestBackupState, newestByStore, poolStatus } from './health.js';

/** Quanti dischi può perdere contemporaneamente un vdev ZFS prima di perdere i dati. */
export function vdevTolerance(vdevName, leafCount) {
  const n = String(vdevName || '').toLowerCase();
  if (n.includes('raidz3')) return 3;
  if (n.includes('raidz2')) return 2;
  if (n.includes('raidz')) return 1;
  if (n.includes('mirror')) return Math.max(1, leafCount - 1);
  return 0; // stripe / disco singolo: nessuna ridondanza
}

/** Quanti dischi può perdere un array RAID hardware / mdadm in base al livello. */
export function raidLevelTolerance(level, driveCount = 2) {
  const s = String(level || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (s === 'RAID0' || s === '0' || s === 'STRIPE') return 0;
  if (s === 'RAID6' || s === '6' || s === 'RAID60' || s === '60') return 2;
  if (s === 'RAID5' || s === '5' || s === 'RAID50' || s === '50') return 1;
  if (s === 'RAID10' || s === '10' || s === 'RAID1E') return 1;
  if (s === 'RAID1' || s === '1' || s === 'MIRROR') return Math.max(1, driveCount - 1);
  return 0;
}

/** Raccoglie i vdev foglia di un albero ZFS (raggruppati per vdev genitore). */
function extractVdevs(devices, parentName = '') {
  /** @type {Map<string, any[]>} */
  const byVdev = new Map();
  const walk = (nodes, parent) => {
    for (const d of nodes || []) {
      if (d.leaf || !d.children?.length) {
        const key = parent || d.name || 'stripe';
        if (!byVdev.has(key)) byVdev.set(key, []);
        byVdev.get(key)?.push(d);
      } else {
        walk(d.children, d.name || parent);
      }
    }
  };
  walk(devices, parentName);
  return byVdev;
}

/** Associa i dischi del controller solo allo specifico array (evita di sommare dischi di altri array sullo stesso controller). */
function drivesForArray(drives, arr) {
  const byCtrl = (drives || []).filter((d) => d.controller === arr.controller);
  const withArr = byCtrl.filter((d) => d.array);
  if (!withArr.length) return byCtrl;
  const arrName = String(arr.name || '').toLowerCase();
  const matched = withArr.filter((d) => {
    const da = String(d.array || '').toLowerCase();
    return da === arrName || arrName.includes(da) || da.includes(arrName);
  });
  return matched.length ? matched : byCtrl;
}

/** Verifica se un disco fisico (`devpath` / `serial`) corrisponde a una foglia ZFS. */
function leafMatchesDisk(zfsLeafName, disk) {
  const lower = String(zfsLeafName || '').toLowerCase();
  if (!lower || !disk) return false;
  if (disk.serial && lower.includes(String(disk.serial).toLowerCase())) return true;
  const base = String(disk.devpath || '')
    .replace(/^\/dev\//, '')
    .toLowerCase();
  return Boolean(base && (lower === base || lower.startsWith(`${base}-`) || lower.startsWith(`${base}p`)));
}

/** Elenco dei componenti simulabili di un server (nodi + dischi fisici/RAID). */
export function simulatableTargets(server) {
  const nodes = (server?.nodes || []).map((n) => ({
    id: `node:${n.name}`,
    kind: /** @type {'node'} */ ('node'),
    name: n.name,
    alreadyFailed: !n.online,
    subtitle: n.online ? 'Nodo online' : 'Già offline',
  }));

  const disks = [];
  const seenSerial = new Set();
  for (const h of server?.hwraid || []) {
    for (const d of h.drives || []) {
      if (d.serial) seenSerial.add(d.serial);
      disks.push({
        id: `hw:${h.node}:${d.controller}:${d.slot}`,
        kind: /** @type {'disk'} */ ('disk'),
        node: h.node,
        slot: d.slot,
        controller: d.controller,
        name: `${d.slot} (${h.node})`,
        model: d.model || 'Disco RAID',
        serial: d.serial || '',
        alreadyFailed: d.health === 'critical',
        subtitle: [d.model, d.serial && `S/N ${d.serial}`].filter(Boolean).join(' · ') || 'RAID HW',
      });
    }
  }
  for (const d of server?.disks || []) {
    if (d.serial && seenSerial.has(d.serial)) continue;
    const shortDev = String(d.devpath || '').replace(/^\/dev\//, '');
    disks.push({
      id: `disk:${d.node}:${d.devpath}`,
      kind: /** @type {'disk'} */ ('disk'),
      node: d.node,
      devpath: d.devpath,
      name: `${shortDev} (${d.node})`,
      model: [d.vendor, d.model].filter(Boolean).join(' ') || 'Disco',
      serial: d.serial || '',
      alreadyFailed: d.health === 'FAILED',
      subtitle: [d.model, d.serial && `S/N ${d.serial}`, d.used].filter(Boolean).join(' · ') || d.devpath,
    });
  }

  return { nodes, disks };
}

/**
 * Simula il guasto contemporaneo di uno o più dischi e/o nodi su un server Proxmox,
 * calcolando il Blast Radius reale su ZFS, RAID hardware, Quorum del cluster e VM/Backup.
 *
 * @param {any} server
 * @param {{ failedDiskIds?: string[], failedNodes?: string[] }} scenario
 * @param {any} [thresholds]
 */
export function simulateFailures(server, scenario = {}, thresholds = {}) {
  const failedDiskSet = new Set(scenario.failedDiskIds || []);
  const failedNodeSet = new Set(scenario.failedNodes || []);
  const { disks: allTargets } = simulatableTargets(server);
  const diskById = new Map(allTargets.map((d) => [d.id, d]));

  // 1) Analisi Quorum / Disponibilità Nodi
  const nodes = server?.nodes || [];
  const totalNodes = Math.max(nodes.length, server?.cluster?.nodes || 0);
  const currentOnline = nodes.filter((n) => n.online).length;
  const newlyDownNodes = nodes.filter((n) => n.online && failedNodeSet.has(n.name)).length;
  const onlineAfter = Math.max(0, currentOnline - newlyDownNodes);
  const quorumNeeded = totalNodes >= 2 ? Math.floor(totalNodes / 2) + 1 : 1;

  /** @type {'ok' | 'edge' | 'lost' | 'down'} */
  let quorumStatus = 'ok';
  if (totalNodes <= 1 && onlineAfter === 0) quorumStatus = 'down';
  else if (totalNodes >= 2 && onlineAfter < quorumNeeded) quorumStatus = 'lost';
  else if (totalNodes >= 2 && onlineAfter === quorumNeeded) quorumStatus = 'edge';

  /** @type {{ name: string, node: string, kind: string, status: 'safe' | 'no_redundancy' | 'data_loss', remainingTolerance: number, detail: string }[]} */
  const impacts = [];

  // 2) Analisi Pool ZFS
  for (const pool of server?.pools || []) {
    const nodeDown = failedNodeSet.has(pool.node);
    const nodeDisks = (server.disks || []).filter((d) => d.node === pool.node);
    const vdevs = extractVdevs(pool.devices || []);
    let worstStatus = /** @type {'safe' | 'no_redundancy' | 'data_loss'} */ ('safe');
    let minRem = 99;
    let detail = `Ridondanza ZFS integra sul pool ${pool.name}.`;

    if (nodeDown) {
      worstStatus = 'data_loss';
      minRem = -1;
      detail = `Il nodo ${pool.node} si spegne: tutti gli storage locali su ${pool.name} diventano irraggiungibili.`;
    } else if (!vdevs.size) {
      minRem = poolStatus(pool) === 'ok' ? 1 : 0;
      worstStatus = minRem === 0 ? 'no_redundancy' : 'safe';
    } else {
      for (const [vdevName, leaves] of vdevs) {
        const tol = vdevTolerance(vdevName, leaves.length);
        let alreadyBad = 0;
        let simBad = 0;
        for (const leaf of leaves) {
          const isBadNow = deviceStatus(leaf) === 'critical';
          if (isBadNow) {
            alreadyBad++;
            continue;
          }
          const matchedPhys = nodeDisks.find((d) => leafMatchesDisk(leaf.name, d));
          if (matchedPhys && failedDiskSet.has(`disk:${matchedPhys.node}:${matchedPhys.devpath}`)) {
            simBad++;
          }
        }
        const rem = tol - (alreadyBad + simBad);
        if (rem < minRem) minRem = rem;
        if (rem < 0) {
          worstStatus = 'data_loss';
          detail = `PERDITA DATI IMMEDIATA sul pool ${pool.name} (${vdevName}): tolleranza max ${tol} ${tol === 1 ? 'disco' : 'dischi'}, con questo guasto i dischi rotti diventano ${alreadyBad + simBad}.`;
        } else if (rem === 0 && worstStatus !== 'data_loss') {
          worstStatus = 'no_redundancy';
          detail =
            alreadyBad + simBad > 0
              ? `Il pool ${pool.name} (${vdevName}) resta acceso ma con ZERO ridondanza residua: il prossimo guasto distrugge i dati.`
              : `Il pool ${pool.name} (${vdevName}) è senza ridondanza (disco singolo / stripe).`;
        } else if (simBad > 0 && worstStatus === 'safe') {
          detail = `Il pool ${pool.name} (${vdevName}) assorbe il guasto senza interruzioni (restano ancora ${rem} ${rem === 1 ? 'disco' : 'dischi'} di margine).`;
        }
      }
    }

    impacts.push({
      name: pool.name,
      node: pool.node,
      kind: 'ZFS',
      status: worstStatus,
      remainingTolerance: minRem === 99 ? 0 : minRem,
      detail,
    });
  }

  // 3) Analisi RAID hardware / mdadm
  for (const h of server?.hwraid || []) {
    const nodeDown = failedNodeSet.has(h.node);
    for (const arr of h.arrays || []) {
      const arrDrives = drivesForArray(h.drives, arr);
      const tol = raidLevelTolerance(arr.level, arrDrives.length);
      let alreadyBad = arrDrives.filter((d) => d.health === 'critical').length;
      if (alreadyBad === 0 && arr.health !== 'ok') alreadyBad = 1;
      let simBad = 0;
      for (const d of arrDrives) {
        if (d.health === 'critical') continue;
        if (failedDiskSet.has(`hw:${h.node}:${d.controller}:${d.slot}`)) simBad++;
      }
      const rem = nodeDown ? -1 : tol - (alreadyBad + simBad);
      const st = rem < 0 ? 'data_loss' : rem === 0 ? 'no_redundancy' : 'safe';
      const detail = nodeDown
        ? `Il nodo ${h.node} si spegne: l'array ${arr.name} diventa non disponibile.`
        : rem < 0
          ? `PERDITA DATI IMMEDIATA su ${arr.name} (${arr.level || 'RAID'}): superata la tolleranza massima di ${tol} ${tol === 1 ? 'disco' : 'dischi'}.`
          : rem === 0
            ? `L'array ${arr.name} (${arr.level || 'RAID'}) resta operativo ma con ZERO ridondanza: sostituire il disco subito.`
            : `L'array ${arr.name} (${arr.level || 'RAID'}) regge il guasto senza fermare le VM (margine residuo: ${rem}).`;
      impacts.push({
        name: arr.name,
        node: h.node,
        kind: arr.controller === 'md' ? 'mdadm' : 'RAID HW',
        status: st,
        remainingTolerance: rem,
        detail,
      });
    }
  }

  // 4) Impatto su VM/CT e paracadute Backup
  const guests = server?.guests || { vmRunning: 0, ctRunning: 0, vmTotal: 0, ctTotal: 0 };
  const backupGuests = server?.backups?.guests || [];
  const ignored = new Set(server?.backupIgnore || []);
  const nowSec = Date.now() / 1000;
  const uncovered = backupGuests.filter((g) => {
    const st = guestBackupState(g, {
      complete: Boolean(server?.backups?.complete),
      ignored: ignored.has(g.vmid),
      thresholds,
      now: nowSec,
    });
    return st.kind === 'nojob' || st.kind === 'none';
  });
  const latestBackup = backupGuests.reduce((max, g) => Math.max(max, g.last || 0), 0);
  const latestBackupAgeHours = latestBackup ? Math.max(1, Math.round((nowSec - latestBackup) / 3600)) : null;

  const simulatedList = [
    ...[...failedNodeSet].map((n) => `nodo ${n}`),
    ...[...failedDiskSet].map((id) => diskById.get(id)?.name || id),
  ];

  // 5) Verdetto finale chiaro e umano
  const hasDataLoss = impacts.some((x) => x.status === 'data_loss');
  const hasZeroRedundancy = impacts.some((x) => x.status === 'no_redundancy');

  /** @type {'safe' | 'warning' | 'disaster'} */
  let verdict = 'safe';
  let headline = 'Nessuna interruzione: la ridondanza regge';
  let explanation = simulatedList.length
    ? `Con il guasto simulato (${simulatedList.join(', ')}), i tuoi servizi continuano a girare senza fermarsi.`
    : 'Seleziona uno o più dischi o nodi qui sotto per testare la tenuta reale del server.';

  if (quorumStatus === 'down') {
    verdict = 'disaster';
    headline = 'SERVER COMPLETAMENTE FERMO';
    explanation = `Senza questo nodo si fermano subito ${guests.vmRunning} VM e ${guests.ctRunning} container.`;
  } else if (quorumStatus === 'lost') {
    verdict = 'disaster';
    headline = `PERDITA DI QUORUM DEL CLUSTER (${onlineAfter}/${totalNodes} nodi)`;
    explanation = `Servono almeno ${quorumNeeded} nodi accesi per mantenere il quorum: il cluster si bloccherebbe e non potrebbe avviare o migrare VM.`;
  } else if (hasDataLoss) {
    verdict = 'disaster';
    headline = 'PERDITA DATI IMMEDIATA SU UNO O PIÙ ARRAY';
    explanation = `La ridondanza non basta ad assorbire questo guasto: i volumi colpiti andrebbero offline e servirebbe il ripristino da backup.`;
  } else if (quorumStatus === 'edge' || hasZeroRedundancy) {
    verdict = 'warning';
    headline = 'RESTA ACCESO, MA CON ZERO MARGINE DI SICUREZZA';
    explanation =
      quorumStatus === 'edge'
        ? `Il cluster resta vivo (${onlineAfter}/${totalNodes} nodi) ma basta un solo altro guasto per perdere il quorum.`
        : 'Lo storage regge questo guasto, ma rimane senza ridondanza: un secondo disco guasto causerebbe perdita dati.';
  }

  return {
    verdict,
    headline,
    explanation,
    simulatedCount: simulatedList.length,
    quorum: { totalNodes, onlineAfter, quorumNeeded, status: quorumStatus },
    impacts,
    guestsAtRisk: {
      runningVms: guests.vmRunning || 0,
      runningCts: guests.ctRunning || 0,
      uncoveredCount: uncovered.length,
      uncoveredNames: uncovered.slice(0, 5).map((g) => `${g.type} ${g.vmid}${g.name ? ` (${g.name})` : ''}`),
      latestBackupAgeHours,
    },
  };
}

/**
 * Scansiona l'intera flotta e individua subito ogni punto fragile ("a 1 solo guasto dal disastro").
 * @param {any[]} servers
 * @param {any} [thresholds]
 */
export function findFragilePoints(servers, thresholds = {}) {
  /** @type {{ id: string, serverId: string, serverName: string, site: string, severity: 'critical' | 'warning', title: string, detail: string, simulateDiskId?: string, simulateNode?: string }[]} */
  const points = [];

  for (const s of servers || []) {
    if (!s || !s.reachable) continue;

    // 1) Cluster sul filo del quorum (es. 2 nodi online su 3)
    const nodes = s.nodes || [];
    const totalNodes = Math.max(nodes.length, s.cluster?.nodes || 0);
    const onlineNodes = nodes.filter((n) => n.online);
    const quorumNeeded = Math.floor(totalNodes / 2) + 1;
    if (totalNodes >= 2 && onlineNodes.length === quorumNeeded) {
      points.push({
        id: `quorum:${s.id}`,
        serverId: s.id,
        serverName: s.name,
        site: s.site || '',
        severity: 'critical',
        title: `Cluster ${s.cluster?.name || s.name} al limite del quorum (${onlineNodes.length}/${totalNodes})`,
        detail: `Se cade ${onlineNodes[0].name}, il cluster perde il quorum e si blocca.`,
        simulateNode: onlineNodes[0].name,
      });
    }

    // 2) Pool ZFS già degradati (0 tolleranza residua)
    for (const pool of s.pools || []) {
      const nodeDisks = (s.disks || []).filter((d) => d.node === pool.node);
      const vdevs = extractVdevs(pool.devices || []);
      for (const [vdevName, leaves] of vdevs) {
        const tol = vdevTolerance(vdevName, leaves.length);
        const badNow = leaves.filter((l) => deviceStatus(l) === 'critical').length;
        const rem = tol - badNow;
        if (rem === 0) {
          const healthyLeaf = leaves.find((l) => deviceStatus(l) !== 'critical');
          const phys = healthyLeaf && nodeDisks.find((d) => leafMatchesDisk(healthyLeaf.name, d));
          points.push({
            id: `zfs:${s.id}:${pool.node}:${pool.name}:${vdevName}`,
            serverId: s.id,
            serverName: s.name,
            site: s.site || '',
            severity: badNow > 0 ? 'critical' : 'warning',
            title: `Pool ZFS ${pool.name} (${pool.node}): ZERO ridondanza residua`,
            detail:
              badNow > 0
                ? `${badNow} disco già guasto su ${vdevName}: se cede ${phys ? phys.devpath : 'un altro disco'} perdi i dati del pool.`
                : `${vdevName} non ha ridondanza: qualsiasi guasto ferma subito il pool.`,
            simulateDiskId: phys ? `disk:${phys.node}:${phys.devpath}` : undefined,
          });
        }
      }
    }

    // 3) RAID hardware / mdadm degradati o RAID 0
    for (const h of s.hwraid || []) {
      for (const arr of h.arrays || []) {
        const arrDrives = drivesForArray(h.drives, arr);
        const tol = raidLevelTolerance(arr.level, arrDrives.length);
        let badNow = arrDrives.filter((d) => d.health === 'critical').length;
        if (badNow === 0 && arr.health !== 'ok') badNow = 1;
        if (tol - badNow <= 0) {
          const healthyDrv = arrDrives.find((d) => d.health !== 'critical');
          points.push({
            id: `hw:${s.id}:${h.node}:${arr.key}`,
            serverId: s.id,
            serverName: s.name,
            site: s.site || '',
            severity: 'critical',
            title: `RAID ${arr.name} (${h.node}): ZERO ridondanza residua`,
            detail: `Un ulteriore guasto su ${arr.name} (${arr.level || 'RAID'}) causa perdita dati immediata.`,
            simulateDiskId: healthyDrv
              ? `hw:${h.node}:${healthyDrv.controller}:${healthyDrv.slot}`
              : undefined,
          });
        }
      }
    }
  }

  // Ignora warning parametri inutilizzati
  void thresholds;
  return points.sort((a, b) => (a.severity === 'critical' ? -1 : 1) - (b.severity === 'critical' ? -1 : 1));
}

/**
 * Valuta la conformità alla regola d'oro Backup 3-2-1 per ogni server PVE e PBS.
 *   3 = almeno 3 copie (dato vivo + backup + sync/offsite)
 *   2 = almeno 2 supporti distinti (storage VM diverso dallo storage backup)
 *   1 = almeno 1 copia fuori sede / su PBS con sync attivo
 *
 * @param {any[]} servers
 * @param {any} [thresholds]
 */
export function analyzeBackup321(servers, thresholds = {}) {
  const nowSec = Date.now() / 1000;
  const pbsServers = (servers || []).filter((s) => s.type === 'pbs' && s.reachable);
  const pbsWithSync = pbsServers.some((pbs) => {
    const stores = pbs.storages || [];
    const groups = pbs.backups?.groups || [];
    const newest = newestByStore(groups);
    return (
      stores.length >= 2 &&
      stores.some((st) => /sync|offsite|remoto|remote/i.test(st.name) && (newest.get(st.name) || 0) > 0)
    );
  });

  const results = [];
  for (const s of servers || []) {
    if (s.type !== 'pve') continue;
    const backupStorages = (s.storages || []).filter(
      (st) => st.active && (st.type === 'pbs' || String(st.content || '').includes('backup')),
    );
    const hasPbsStorage = backupStorages.some((st) => st.type === 'pbs');
    const hasSeparateMedia = backupStorages.some(
      (st) => st.type === 'pbs' || st.type === 'nfs' || st.type === 'cifs' || /usb|backup/i.test(st.name),
    );
    const guests = s.backups?.guests || [];
    const ignored = new Set(s.backupIgnore || []);
    const activeGuests = guests.filter((g) => !ignored.has(g.vmid));
    const uncovered = [];
    let okCount = 0;

    for (const g of activeGuests) {
      const st = guestBackupState(g, {
        complete: Boolean(s.backups?.complete),
        ignored: false,
        thresholds,
        now: nowSec,
      });
      if (st.status === 'ok') okCount++;
      else
        uncovered.push({ vmid: g.vmid, name: g.name || '', type: g.type, kind: st.kind, status: st.status });
    }

    const protectedPct = activeGuests.length ? Math.round((okCount / activeGuests.length) * 100) : 100;
    const rule2Media = hasSeparateMedia;
    const rule1Offsite = hasPbsStorage && (pbsWithSync || pbsServers.length >= 2);
    const rule3Copies = okCount > 0 && rule2Media && rule1Offsite && uncovered.length === 0;

    const score = (rule3Copies ? 1 : 0) + (rule2Media ? 1 : 0) + (rule1Offsite ? 1 : 0);
    const status =
      !s.reachable || uncovered.some((u) => u.kind === 'nojob' || u.kind === 'none')
        ? 'critical'
        : score < 3 || uncovered.length > 0
          ? 'warning'
          : 'ok';

    results.push({
      serverId: s.id,
      serverName: s.name,
      site: s.site || '',
      reachable: Boolean(s.reachable),
      totalGuests: activeGuests.length,
      protectedCount: okCount,
      protectedPct,
      uncovered,
      rules: { copies3: rule3Copies, media2: rule2Media, offsite1: rule1Offsite },
      backupTargets: backupStorages.map((st) => `${st.name} (${st.type})`),
      score,
      status,
    });
  }

  return results;
}
