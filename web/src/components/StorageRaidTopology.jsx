import { useMemo } from 'react';
import { Archive, CircuitBoard, Database, HardDrive, Layers } from 'lucide-react';
import { TopologyCanvas } from './TopologyCanvas.jsx';
import {
  deviceStatus,
  diskStatus,
  hwDriveStatus,
  poolStatus,
  storageStatus,
} from '../../../shared/health.js';
import { bytes, pct } from '../format.js';
import { fullName } from '../../../shared/servers.js';

/** Raccoglie i dischi foglia di un albero ZFS con il vdev genitore più vicino. */
function collectZfsLeaves(devices, parentName = '') {
  const out = [];
  for (const d of devices || []) {
    if (d.leaf || !d.children?.length) {
      out.push({ dev: d, vdev: parentName || d.name });
    } else {
      out.push(...collectZfsLeaves(d.children, d.name));
    }
  }
  return out;
}

/** Trova il disco fisico SMART corrispondente a un nome vdev ZFS (es. `ata-ST16000_ZR5A1B2D` o `sda`). */
function matchPhysicalDisk(zfsName, nodeDisks) {
  const lower = String(zfsName || '').toLowerCase();
  if (!lower) return null;
  for (const d of nodeDisks) {
    if (d.serial && lower.includes(d.serial.toLowerCase())) return d;
    const base = String(d.devpath || '')
      .replace(/^\/dev\//, '')
      .toLowerCase();
    if (base && (lower === base || lower.startsWith(`${base}-`) || lower.startsWith(`${base}p`))) return d;
  }
  return null;
}

/**
 * Mappa topologica Storage → Pool / Controller → Ridondanza / Array → Dischi Fisici
 * (ispirata alla Storage Topology di AtlasPVE). Funziona sia per un singolo server che per l'intera flotta.
 *
 * @param {{ servers: any[], thresholds: any, title?: string }} props
 */
export function StorageRaidTopology({ servers, thresholds, title = 'Topologia Storage, RAID e Dischi' }) {
  const { columns, edges, summary } = useMemo(() => {
    const storageNodes = [];
    const poolCtrlNodes = [];
    const arrayNodes = [];
    const diskNodes = [];
    const edgesOut = [];
    const addedDiskIds = new Set();

    const multiServer = servers.length > 1;

    for (const s of servers) {
      if (!s.reachable) continue;
      const sLabel = multiServer ? fullName(s) : '';
      const serverDisks = s.disks || [];

      // 1) Storage / Datastore
      const storageIdsByPool = new Map();
      const serverStorageIds = [];
      for (const st of s.storages || []) {
        const id = `st:${s.id}:${st.node}:${st.name}`;
        const fill = pct(st.used, st.total);
        const status = storageStatus(st, thresholds);
        storageNodes.push({
          id,
          title: st.name,
          subtitle: `${st.type || 'storage'} · ${bytes(st.used)} / ${bytes(st.total)}`,
          meta: [sLabel, st.shared ? 'condiviso' : st.node].filter(Boolean).join(' · '),
          status,
          icon: Archive,
          accent: status === 'critical' ? 'rose' : status === 'warning' ? 'amber' : 'blue',
          ring: st.total ? fill : null,
          ringWarn: thresholds?.storageWarn ?? 85,
          ringCrit: thresholds?.storageCrit ?? 95,
          link: multiServer ? `/servers/${s.id}` : undefined,
          details: [
            ...(sLabel ? [{ label: 'Server', value: sLabel }] : []),
            { label: 'Tipo', value: st.type || '—' },
            { label: 'Spazio usato', value: `${bytes(st.used)} / ${bytes(st.total)} (${fill.toFixed(0)}%)` },
            { label: 'Nodo', value: st.shared ? 'Condiviso' : st.node },
          ],
        });
        serverStorageIds.push({ id, st, status });
        if (st.type === 'zfspool') {
          const poolKey = st.name === 'local-zfs' ? 'rpool' : st.name;
          if (!storageIdsByPool.has(poolKey)) storageIdsByPool.set(poolKey, []);
          storageIdsByPool.get(poolKey).push({ id, node: st.node, status });
        }
      }

      // 2) Pool ZFS -> Vdev -> Dischi
      for (const pool of s.pools || []) {
        const poolId = `zp:${s.id}:${pool.node}:${pool.name}`;
        const pStatus = poolStatus(pool);
        const used = pct(pool.alloc, pool.size);
        poolCtrlNodes.push({
          id: poolId,
          title: pool.name,
          subtitle: `ZFS · ${pool.health}`,
          meta: [sLabel, pool.node].filter(Boolean).join(' · '),
          badge: 'ZFS',
          status: pStatus,
          icon: Database,
          accent: pStatus === 'critical' ? 'rose' : pStatus === 'warning' ? 'amber' : 'emerald',
          ring: pool.size ? used : null,
          ringWarn: thresholds?.storageWarn ?? 85,
          ringCrit: thresholds?.storageCrit ?? 95,
          link: multiServer ? `/servers/${s.id}` : undefined,
          details: [
            ...(sLabel ? [{ label: 'Server', value: sLabel }] : []),
            { label: 'Nodo', value: pool.node },
            { label: 'Salute pool', value: pool.health },
            { label: 'Capacità', value: `${bytes(pool.alloc)} / ${bytes(pool.size)}` },
            ...(pool.scan ? [{ label: 'Scan', value: pool.scan }] : []),
          ],
        });

        // Collega gli storage zfspool o PBS al pool ZFS corrispondente
        const linkedStores = storageIdsByPool.get(pool.name) || [];
        let attached = false;
        for (const ls of linkedStores) {
          if (!ls.node || ls.node === pool.node) {
            edgesOut.push({ from: ls.id, to: poolId, status: pStatus === 'ok' ? ls.status : pStatus });
            attached = true;
          }
        }
        if (!attached && s.type === 'pbs') {
          for (const item of serverStorageIds) {
            edgesOut.push({ from: item.id, to: poolId, status: pStatus === 'ok' ? item.status : pStatus });
          }
        }

        const nodeDisks = serverDisks.filter((d) => d.node === pool.node);
        const leaves = collectZfsLeaves(pool.devices || []);
        const byVdev = new Map();
        for (const item of leaves) {
          if (!byVdev.has(item.vdev)) byVdev.set(item.vdev, []);
          byVdev.get(item.vdev).push(item.dev);
        }

        for (const [vdevName, devs] of byVdev) {
          const vdevId = `vdev:${poolId}:${vdevName}`;
          const vStatus = devs.some((d) => deviceStatus(d) === 'critical')
            ? 'critical'
            : devs.some((d) => deviceStatus(d) === 'warning')
              ? 'warning'
              : pStatus;
          arrayNodes.push({
            id: vdevId,
            title: vdevName,
            subtitle: `${devs.length} ${devs.length === 1 ? 'disco' : 'dischi'} · ${pool.name}`,
            meta: pool.node,
            status: vStatus,
            icon: Layers,
            accent: vStatus === 'critical' ? 'rose' : vStatus === 'warning' ? 'amber' : 'cyan',
            details: [
              { label: 'Pool ZFS', value: pool.name },
              { label: 'Vdev', value: vdevName },
              { label: 'Dischi membri', value: String(devs.length) },
            ],
          });
          edgesOut.push({ from: poolId, to: vdevId, status: vStatus });

          for (const dev of devs) {
            const phys = matchPhysicalDisk(dev.name, nodeDisks);
            const dId = phys ? `disk:${s.id}:${phys.node}:${phys.devpath}` : `zfsdisk:${vdevId}:${dev.name}`;
            const zSt = deviceStatus(dev);
            const pSt = phys ? diskStatus(phys, thresholds) : 'ok';
            const dStatus =
              zSt === 'critical' || pSt === 'critical'
                ? 'critical'
                : zSt === 'warning' || pSt === 'warning'
                  ? 'warning'
                  : 'ok';

            if (!addedDiskIds.has(dId)) {
              addedDiskIds.add(dId);
              const shortName = phys ? phys.devpath.replace(/^\/dev\//, '') : dev.name;
              diskNodes.push({
                id: dId,
                title: shortName,
                subtitle: phys
                  ? [phys.vendor, phys.model].filter(Boolean).join(' ') || phys.type.toUpperCase()
                  : `ZFS ${dev.state}`,
                meta: [
                  phys?.serial && `S/N ${phys.serial}`,
                  typeof phys?.temp === 'number' && `${phys.temp}°C`,
                  phys?.size && bytes(phys.size),
                ]
                  .filter(Boolean)
                  .join(' · '),
                badge: phys?.type && phys.type !== 'unknown' ? phys.type.toUpperCase() : undefined,
                status: dStatus,
                icon: HardDrive,
                accent: dStatus === 'critical' ? 'rose' : dStatus === 'warning' ? 'amber' : 'emerald',
                ring: typeof phys?.wearout === 'number' ? phys.wearout : null,
                ringInvert: true,
                ringWarn: thresholds?.wearoutWarn ?? 20,
                ringCrit: thresholds?.wearoutCrit ?? 5,
                copyText: phys?.serial || undefined,
                copyLabel: 'Copia seriale',
                details: [
                  { label: 'Nodo', value: pool.node },
                  { label: 'Stato ZFS', value: `${dev.state} (R:${dev.read} W:${dev.write} C:${dev.cksum})` },
                  ...(phys?.serial ? [{ label: 'Seriale', value: phys.serial }] : []),
                  ...(typeof phys?.temp === 'number'
                    ? [{ label: 'Temperatura', value: `${phys.temp}°C` }]
                    : []),
                  ...(typeof phys?.wearout === 'number'
                    ? [{ label: 'Vita SSD', value: `${phys.wearout}%` }]
                    : []),
                  ...(dev.msg ? [{ label: 'Messaggio', value: dev.msg }] : []),
                ],
              });
            }
            edgesOut.push({ from: vdevId, to: dId, status: dStatus });
          }
        }
      }

      // 3) Controller RAID hardware & mdadm -> Array -> Dischi fisici
      for (const h of s.hwraid || []) {
        for (const ctrl of h.controllers || []) {
          const ctrlId = `hwc:${s.id}:${h.node}:${ctrl.id}`;
          const ctrlArrays = (h.arrays || []).filter((a) => a.controller === ctrl.id);
          const ctrlDrives = (h.drives || []).filter((d) => d.controller === ctrl.id);
          const cStatus =
            ctrl.health === 'critical' ||
            ctrlArrays.some((a) => a.health === 'critical') ||
            ctrlDrives.some((d) => hwDriveStatus(d, thresholds) === 'critical')
              ? 'critical'
              : ctrl.health === 'warning' ||
                  ctrl.battery?.health === 'warning' ||
                  ctrlArrays.some((a) => a.health === 'warning') ||
                  ctrlDrives.some((d) => hwDriveStatus(d, thresholds) === 'warning')
                ? 'warning'
                : 'ok';

          poolCtrlNodes.push({
            id: ctrlId,
            title: ctrl.model || 'Controller RAID',
            subtitle: `${ctrl.vendor} · ${ctrl.state || 'OK'}`,
            meta: [sLabel, h.node, ctrl.battery && `BBU ${ctrl.battery.state}`].filter(Boolean).join(' · '),
            badge: ctrl.tool === 'mdadm' ? 'MDADM' : 'HW RAID',
            status: cStatus,
            icon: CircuitBoard,
            accent: cStatus === 'critical' ? 'rose' : cStatus === 'warning' ? 'amber' : 'violet',
            link: multiServer ? `/servers/${s.id}` : undefined,
            details: [
              ...(sLabel ? [{ label: 'Server', value: sLabel }] : []),
              { label: 'Nodo', value: h.node },
              { label: 'Stato', value: ctrl.state || 'OK' },
              ...(ctrl.serial ? [{ label: 'Seriale', value: ctrl.serial }] : []),
              ...(ctrl.firmware ? [{ label: 'Firmware', value: ctrl.firmware }] : []),
              ...(ctrl.battery ? [{ label: 'Batteria / Cache', value: ctrl.battery.state }] : []),
            ],
          });

          // Collega storage locali non-ZFS sullo stesso nodo al controller RAID hardware
          for (const item of serverStorageIds) {
            if (
              item.st.type !== 'zfspool' &&
              item.st.type !== 'nfs' &&
              item.st.type !== 'pbs' &&
              item.st.node === h.node
            ) {
              edgesOut.push({ from: item.id, to: ctrlId, status: cStatus === 'ok' ? item.status : cStatus });
            }
          }

          const arrayIdByName = new Map();
          for (const arr of ctrlArrays) {
            const arrId = `hwa:${s.id}:${h.node}:${arr.key}`;
            arrayIdByName.set(arr.name, arrId);
            arrayNodes.push({
              id: arrId,
              title: arr.name,
              subtitle: [arr.level, arr.size].filter(Boolean).join(' · ') || arr.state,
              meta: `${arr.state} · ${h.node}`,
              badge: arr.level || undefined,
              status: arr.health,
              icon: Layers,
              accent: arr.health === 'critical' ? 'rose' : arr.health === 'warning' ? 'amber' : 'orange',
              details: [
                { label: 'Controller', value: ctrl.model },
                { label: 'Livello RAID', value: arr.level || '—' },
                { label: 'Capacità', value: arr.size || '—' },
                { label: 'Stato', value: arr.state },
              ],
            });
            edgesOut.push({ from: ctrlId, to: arrId, status: arr.health });
          }

          for (const drv of ctrlDrives) {
            const dId = `hwd:${s.id}:${h.node}:${ctrl.id}:${drv.slot}`;
            const eff = hwDriveStatus(drv, thresholds);
            if (!addedDiskIds.has(dId)) {
              addedDiskIds.add(dId);
              diskNodes.push({
                id: dId,
                title: `Slot ${drv.slot}`,
                subtitle: drv.model || drv.state,
                meta: [
                  drv.serial && `S/N ${drv.serial}`,
                  typeof drv.tempC === 'number' ? `${drv.tempC}°C` : drv.temperature,
                  drv.size,
                ]
                  .filter(Boolean)
                  .join(' · '),
                badge: drv.type ? drv.type.split(' ').at(-1) : undefined,
                status: eff,
                icon: HardDrive,
                accent: eff === 'critical' ? 'rose' : eff === 'warning' ? 'amber' : 'emerald',
                ring: typeof drv.wearout === 'number' ? drv.wearout : null,
                ringInvert: true,
                ringWarn: thresholds?.wearoutWarn ?? 20,
                ringCrit: thresholds?.wearoutCrit ?? 5,
                copyText: drv.serial || undefined,
                copyLabel: 'Copia seriale',
                details: [
                  { label: 'Nodo', value: h.node },
                  { label: 'Slot', value: drv.slot },
                  { label: 'Stato', value: drv.state },
                  ...(drv.serial ? [{ label: 'Seriale', value: drv.serial }] : []),
                  ...(typeof drv.tempC === 'number'
                    ? [{ label: 'Temperatura', value: `${drv.tempC}°C` }]
                    : []),
                  ...(typeof drv.wearout === 'number'
                    ? [{ label: 'Vita SSD', value: `${drv.wearout}%` }]
                    : []),
                  ...(drv.notes ? [{ label: 'Avvisi', value: drv.notes }] : []),
                ],
              });
            }
            const parentArrId = drv.array && arrayIdByName.get(drv.array);
            edgesOut.push({ from: parentArrId || ctrlId, to: dId, status: eff });
          }
        }
      }
    }

    const totalAlarms = [...poolCtrlNodes, ...arrayNodes, ...diskNodes].filter(
      (n) => n.status === 'critical' || n.status === 'warning',
    ).length;

    return {
      columns: [
        {
          id: 'storages',
          title: 'Storage',
          subtitle: `${storageNodes.length} aree`,
          width: 224,
          nodes: storageNodes,
        },
        {
          id: 'pools',
          title: 'Pool / Controller',
          subtitle: `${poolCtrlNodes.length} gestori`,
          width: 230,
          nodes: poolCtrlNodes,
        },
        {
          id: 'arrays',
          title: 'Ridondanza / RAID',
          subtitle: `${arrayNodes.length} array`,
          width: 220,
          nodes: arrayNodes,
        },
        {
          id: 'disks',
          title: 'Dischi fisici',
          subtitle: `${diskNodes.length} dischi`,
          width: 240,
          nodes: diskNodes,
        },
      ],
      edges: edgesOut,
      summary: `${storageNodes.length} storage · ${arrayNodes.length} RAID · ${diskNodes.length} dischi${totalAlarms ? ` · ${totalAlarms} avvisi` : ''}`,
    };
  }, [servers, thresholds]);

  return (
    <TopologyCanvas
      title={title}
      summary={summary}
      columns={columns}
      edges={edges}
      emptyText="Nessun pool ZFS, controller RAID o disco disponibile per la mappa."
    />
  );
}
