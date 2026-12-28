import { useMemo } from 'react';
import { Activity, Cpu, Database, HardDrive, MapPin, Server } from 'lucide-react';
import { TopologyCanvas } from './TopologyCanvas.jsx';
import { groupBySite } from '../sites.js';
import { diskStatus, hwDriveStatus, poolStatus } from '../../../shared/health.js';
import { ago, pct } from '../format.js';

/**
 * Mappa topologica dell'intera infrastruttura:
 *   ProxPulse → Sedi → Server (PVE / PBS) → Nodi & Stato RAID/Dischi
 *
 * @param {{ overview: any }} props
 */
export function InfraTopology({ overview }) {
  const { columns, edges, summary } = useMemo(() => {
    const servers = overview?.servers || [];
    const thresholds = overview?.thresholds || {};
    const groups = groupBySite(servers);

    const overall =
      overview?.summary?.servers?.offline || overview?.summary?.servers?.critical
        ? 'critical'
        : overview?.summary?.servers?.warning
          ? 'warning'
          : 'ok';

    const hubNodes = [
      {
        id: 'hub',
        title: 'ProxPulse',
        subtitle: `${overview?.summary?.servers?.online ?? 0}/${servers.length} server online`,
        meta: `${groups.length} ${groups.length === 1 ? 'sede' : 'sedi'} · ${overview?.summary?.disks?.total ?? 0} dischi`,
        status: overall,
        icon: Activity,
        accent: 'blue',
        details: [
          { label: 'Server online', value: `${overview?.summary?.servers?.online ?? 0}/${servers.length}` },
          {
            label: 'Nodi attivi',
            value: `${overview?.summary?.nodes?.online ?? 0}/${overview?.summary?.nodes?.total ?? 0}`,
          },
          { label: 'Dischi guasti', value: String(overview?.summary?.disks?.failed ?? 0) },
          { label: 'RAID con problemi', value: String(overview?.summary?.raid?.problems ?? 0) },
        ],
      },
    ];

    const siteNodes = [];
    const serverNodes = [];
    const leafNodes = [];
    const edgesOut = [];

    for (const g of groups) {
      const siteId = `site:${g.name}`;
      const onlineInSite = g.servers.filter((s) => s.reachable).length;
      siteNodes.push({
        id: siteId,
        title: g.name,
        subtitle: `${onlineInSite}/${g.servers.length} online`,
        status: g.status,
        icon: MapPin,
        accent:
          g.status === 'critical' || g.status === 'offline'
            ? 'rose'
            : g.status === 'warning'
              ? 'amber'
              : 'violet',
        link: `/sites/${encodeURIComponent(g.name)}`,
        linkLabel: 'Apri sede',
        details: [
          { label: 'Server nella sede', value: String(g.servers.length) },
          { label: 'Online', value: `${onlineInSite}/${g.servers.length}` },
        ],
      });
      edgesOut.push({ from: 'hub', to: siteId, status: g.status });

      for (const s of g.servers) {
        const srvId = `srv:${s.id}`;
        const hwArrays = (s.hwraid || []).flatMap((h) => h.arrays);
        const hwDrives = (s.hwraid || []).flatMap((h) => h.drives);
        const failedDisks =
          (s.disks || []).filter((d) => diskStatus(d, thresholds) === 'critical').length +
          hwDrives.filter((d) => hwDriveStatus(d, thresholds) === 'critical').length;
        const badRaid =
          (s.pools || []).filter((p) => poolStatus(p) !== 'ok').length +
          hwArrays.filter((a) => a.health !== 'ok').length;
        const memNodes = (s.nodes || []).filter((n) => n.online && n.maxmem);
        const memPct = memNodes.length
          ? pct(
              memNodes.reduce((a, n) => a + (n.mem || 0), 0),
              memNodes.reduce((a, n) => a + n.maxmem, 0),
            )
          : null;

        serverNodes.push({
          id: srvId,
          title: s.name,
          subtitle: s.reachable
            ? s.version || 'Online'
            : s.awaitingAgent
              ? 'In attesa dell’agent'
              : s.pending
                ? 'In verifica'
                : 'Offline',
          meta: s.lastReportAt ? `dati ${ago(s.lastReportAt)}` : s.host || 'agent',
          badge: s.type === 'pbs' ? 'PBS' : 'PVE',
          status: s.status,
          icon: s.type === 'pbs' ? Database : Server,
          accent: s.type === 'pbs' ? 'cyan' : 'orange',
          ring: s.reachable && memPct !== null ? memPct : null,
          link: `/servers/${s.id}`,
          linkLabel: 'Apri server',
          details: [
            { label: 'Sede', value: g.name },
            {
              label: 'Nodi',
              value: `${(s.nodes || []).filter((n) => n.online).length}/${(s.nodes || []).length}`,
            },
            {
              label: 'Dischi',
              value: failedDisks ? `${failedDisks} guasti` : `${(s.disks || []).length + hwDrives.length} OK`,
            },
            {
              label: 'RAID',
              value:
                (s.pools || []).length + hwArrays.length
                  ? badRaid
                    ? `${badRaid} con problemi`
                    : `${(s.pools || []).length + hwArrays.length} OK`
                  : 'Nessuno',
            },
          ],
        });
        edgesOut.push({ from: siteId, to: srvId, status: s.status });

        if (!s.reachable) {
          const offId = `leaf:${s.id}:off`;
          leafNodes.push({
            id: offId,
            title: s.awaitingAgent ? 'Agent da installare' : 'Nessun segnale',
            subtitle: s.error || 'Server offline',
            status: s.awaitingAgent ? 'pending' : 'offline',
            icon: Server,
            accent: s.awaitingAgent ? 'amber' : 'rose',
            link: `/servers/${s.id}`,
            linkLabel: s.awaitingAgent ? 'Collega agent' : 'Verifica server',
          });
          edgesOut.push({ from: srvId, to: offId, status: s.awaitingAgent ? 'pending' : 'offline' });
          continue;
        }

        // Nodi del server (cluster o singolo)
        for (const n of s.nodes || []) {
          const nId = `node:${s.id}:${n.name}`;
          const nodeDisks = (s.disks || []).filter((d) => d.node === n.name);
          const nodeHw = (s.hwraid || []).find((h) => h.node === n.name);
          const nodePools = (s.pools || []).filter((p) => p.node === n.name);
          const nodeFailed =
            nodeDisks.filter((d) => diskStatus(d, thresholds) === 'critical').length +
            (nodeHw?.drives || []).filter((d) => hwDriveStatus(d, thresholds) === 'critical').length;
          const nodeBadRaid =
            nodePools.filter((p) => poolStatus(p) !== 'ok').length +
            (nodeHw?.arrays || []).filter((a) => a.health !== 'ok').length;
          const nodeStatus = !n.online
            ? 'critical'
            : nodeFailed || nodeBadRaid
              ? 'critical'
              : nodeDisks.some((d) => diskStatus(d, thresholds) === 'warning')
                ? 'warning'
                : 'ok';
          const raidCount = nodePools.length + (nodeHw?.arrays?.length || 0);
          const diskCount = nodeDisks.length + (nodeHw?.drives?.length || 0);

          leafNodes.push({
            id: nId,
            title: n.name,
            subtitle: !n.online ? 'Nodo offline' : `${diskCount} dischi · ${raidCount} RAID`,
            meta: !n.online
              ? 'Non raggiungibile'
              : nodeFailed
                ? `${nodeFailed} disco guasto`
                : nodeBadRaid
                  ? `${nodeBadRaid} RAID con problemi`
                  : n.cpu !== null
                    ? `CPU ${(n.cpu * 100).toFixed(0)}%`
                    : 'Operativo',
            status: nodeStatus,
            icon: nodeFailed || nodeBadRaid ? HardDrive : Cpu,
            accent: nodeStatus === 'critical' ? 'rose' : nodeStatus === 'warning' ? 'amber' : 'emerald',
            ring: n.online && n.cpu !== null ? n.cpu * 100 : null,
            ringWarn: 80,
            ringCrit: 95,
            link: `/servers/${s.id}`,
            linkLabel: 'Apri dettagli',
            details: [
              { label: 'Server', value: `${g.name} · ${s.name}` },
              { label: 'Stato nodo', value: n.online ? 'Online' : 'Offline' },
              {
                label: 'Dischi',
                value: nodeFailed ? `${nodeFailed} guasti su ${diskCount}` : `${diskCount} totali`,
              },
              { label: 'RAID', value: nodeBadRaid ? `${nodeBadRaid} con problemi` : `${raidCount} integri` },
            ],
          });
          edgesOut.push({ from: srvId, to: nId, status: nodeStatus });
        }
      }
    }

    const siteLabel = `${siteNodes.length} ${siteNodes.length === 1 ? 'sede' : 'sedi'}`;
    const nodeLabel = `${leafNodes.length} ${leafNodes.length === 1 ? 'nodo' : 'nodi'}`;
    return {
      columns: [
        { id: 'hub', title: 'Monitoraggio', subtitle: 'Centrale', width: 210, nodes: hubNodes },
        { id: 'sites', title: 'Sedi', subtitle: siteLabel, width: 210, nodes: siteNodes },
        {
          id: 'servers',
          title: 'Server',
          subtitle: `${serverNodes.length} PVE / PBS`,
          width: 240,
          nodes: serverNodes,
        },
        {
          id: 'nodes',
          title: 'Nodi & Dischi',
          subtitle: nodeLabel,
          width: 230,
          nodes: leafNodes,
        },
      ],
      edges: edgesOut,
      summary: `${siteLabel} · ${serverNodes.length} server · ${nodeLabel}`,
    };
  }, [overview]);

  return (
    <TopologyCanvas
      title="Topologia dell'infrastruttura"
      summary={summary}
      columns={columns}
      edges={edges}
      emptyText="Collega la prima sede per vedere la mappa dell'infrastruttura."
    />
  );
}
