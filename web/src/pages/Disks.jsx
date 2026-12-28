import { useMemo, useState } from 'react';
import {
  HardDrive,
  Database,
  CircuitBoard,
  List,
  Network,
  LayoutGrid,
  Thermometer,
  Gauge,
} from 'lucide-react';
import { HwRaidNode, hwNodeStatus } from '../components/hwraid.jsx';
import { StorageRaidTopology } from '../components/StorageRaidTopology.jsx';
import { DriveBayView } from '../components/DriveBayView.jsx';
import { useData } from '../data.jsx';
import {
  Card,
  CardHeader,
  MetricStrip,
  PageHeader,
  Segmented,
  StatusDot,
  ViewSwitch,
} from '../components/ui.jsx';
import { Loading } from '../useApi.jsx';
import { DiskTable, PoolCard } from '../components/health.jsx';
import { diskStatus, hwDriveStatus, poolStatus } from '../../../shared/health.js';
import { fullName } from '../../../shared/servers.js';

/** @type {[string, string][]} */
const FILTERS = [
  ['all', 'Tutti'],
  ['problems', 'Con problemi'],
  ['ok', 'Sani'],
];

export default function Disks() {
  const { overview, error } = useData();
  // Vista visuale predefinita: Bay dischi stile frontale rack con ispettore Disco selezionato
  const [view, setView] = useState('bays');
  const [serverFilter, setServerFilter] = useState('all');
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');

  const { disks, pools, hw } = useMemo(() => {
    const disks = [];
    const pools = [];
    const hw = [];
    const src =
      serverFilter === 'all'
        ? overview?.servers || []
        : (overview?.servers || []).filter((s) => s.id === serverFilter);
    for (const s of src) {
      for (const h of s.hwraid || []) hw.push({ ...h, serverId: s.id, serverName: fullName(s) });
      for (const d of s.disks || []) disks.push({ ...d, serverId: s.id, serverName: fullName(s) });
      for (const p of s.pools || []) pools.push({ ...p, serverId: s.id, serverName: fullName(s) });
    }
    return { disks, pools, hw };
  }, [overview, serverFilter]);

  if (!overview) return <Loading error={error} />;
  const t = overview.thresholds;
  const rank = { critical: 0, warning: 1, pending: 2, ok: 3 };
  const needle = q.trim().toLowerCase();
  const shown = disks
    .filter((d) => {
      const st = diskStatus(d, t);
      if (filter === 'problems' && st === 'ok') return false;
      if (filter === 'ok' && st !== 'ok') return false;
      if (!needle) return true;
      return [d.serverName, d.node, d.devpath, d.model, d.serial, d.vendor]
        .join(' ')
        .toLowerCase()
        .includes(needle);
    })
    .sort((a, b) => rank[diskStatus(a, t)] - rank[diskStatus(b, t)]);
  const sortedPools = [...pools].sort(
    (a, b) => Number(poolStatus(a) === 'ok') - Number(poolStatus(b) === 'ok'),
  );
  const hwDrives = hw.flatMap((h) => h.drives);
  const hwArrays = hw.flatMap((h) => h.arrays);
  const totalDisks = disks.length + hwDrives.length;
  const failed =
    disks.filter((d) => diskStatus(d, t) === 'critical').length +
    hwDrives.filter((d) => hwDriveStatus(d, t) === 'critical').length;
  const totalRaids = pools.length + hwArrays.length;
  const badPools =
    pools.filter((p) => poolStatus(p) !== 'ok').length + hwArrays.filter((a) => a.health !== 'ok').length;
  const hwRank = { critical: 0, warning: 1, ok: 2 };
  const sortedHw = [...hw].sort((a, b) => hwRank[hwNodeStatus(a, t)] - hwRank[hwNodeStatus(b, t)]);

  const visualServers =
    serverFilter === 'all' ? overview.servers : overview.servers.filter((s) => s.id === serverFilter);
  const disksPct = totalDisks ? Math.round(((totalDisks - failed) / totalDisks) * 100) : 100;
  const raidPct = totalRaids ? Math.round(((totalRaids - badPools) / totalRaids) * 100) : 100;
  const allTemps = [
    ...disks.map((d) => d.temp).filter((v) => typeof v === 'number'),
    ...hwDrives.map((d) => d.tempC).filter((v) => typeof v === 'number'),
  ];
  const maxTemp = allTemps.length ? Math.max(...allTemps) : null;
  const allWear = [
    ...disks.map((d) => d.wearout).filter((v) => typeof v === 'number'),
    ...hwDrives.map((d) => d.wearout).filter((v) => typeof v === 'number'),
  ];
  const minWear = allWear.length ? Math.min(...allWear) : null;
  const tempStatus =
    maxTemp === null
      ? 'ok'
      : maxTemp >= (t?.diskTempCrit ?? 65)
        ? 'critical'
        : maxTemp >= (t?.diskTempWarn ?? 55)
          ? 'warning'
          : 'ok';
  const wearStatus =
    minWear === null
      ? 'ok'
      : minWear <= (t?.wearoutCrit ?? 5)
        ? 'critical'
        : minWear <= (t?.wearoutWarn ?? 20)
          ? 'warning'
          : 'ok';

  return (
    <>
      <PageHeader
        icon={HardDrive}
        iconTone="orange"
        title="Dischi e RAID"
        subtitle={`${totalDisks} dischi · ${pools.length} pool ZFS · ${hwArrays.length} array hardware`}
        right={
          <ViewSwitch
            label="Modalità Dischi e RAID"
            value={view}
            onChange={setView}
            options={[
              { id: 'bays', label: 'Bay dischi', icon: LayoutGrid },
              { id: 'map', label: 'Mappa RAID', icon: Network },
              { id: 'list', label: 'Tabella', icon: List },
            ]}
          />
        }
      />

      {/* Unica barra telemetrica compatta: i Bay fisici partono subito in primo piano */}
      <MetricStrip
        className="mb-4"
        ariaLabel="Salute dischi e RAID"
        items={[
          {
            icon: HardDrive,
            label: 'Salute Dischi',
            value: failed ? `${failed} ${failed === 1 ? 'guasto' : 'guasti'}` : `${totalDisks} sani`,
            sub: failed ? `Su ${totalDisks} dischi` : 'SMART & controller OK',
            ring: totalDisks ? disksPct : undefined,
            ringInvert: true,
            status: failed ? 'critical' : 'ok',
          },
          {
            icon: Database,
            label: 'Array RAID & ZFS',
            value: badPools ? `${badPools} degradati` : totalRaids ? `${totalRaids} integri` : 'Nessuno',
            sub: `${pools.length} ZFS · ${hwArrays.length} HW`,
            ring: totalRaids ? raidPct : undefined,
            ringInvert: true,
            status: badPools ? 'critical' : 'ok',
            onClick: () => setView('map'),
          },
          {
            icon: Thermometer,
            label: 'Temp. massima',
            value: maxTemp !== null ? `${maxTemp}°C` : '—',
            sub:
              tempStatus === 'critical'
                ? 'Oltre soglia critica!'
                : tempStatus === 'warning'
                  ? 'Disco caldo'
                  : 'Nella norma',
            status: tempStatus,
          },
          {
            icon: Gauge,
            label: 'Vita SSD minima',
            value: minWear !== null ? `${minWear}%` : '—',
            sub:
              wearStatus === 'critical'
                ? 'SSD a fine vita!'
                : wearStatus === 'warning'
                  ? 'Pianifica sostituzione'
                  : minWear !== null
                    ? 'Usura ottima'
                    : 'Nessun SSD',
            ring: minWear !== null ? minWear : undefined,
            ringInvert: true,
            status: wearStatus,
          },
        ]}
      />

      {/* Filtro rapido per server compatto */}
      {overview.servers.length > 1 && (
        <div className="mb-4 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtra per server">
          <button
            type="button"
            aria-pressed={serverFilter === 'all'}
            onClick={() => setServerFilter('all')}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
              serverFilter === 'all'
                ? 'border-[#2563eb] bg-[#2563eb] text-white shadow-[0_6px_16px_-6px_rgb(37_99_235/0.6)]'
                : 'border-line/80 bg-surface/80 text-muted hover:border-line-strong hover:text-fg'
            }`}
          >
            Tutti ({overview.servers.length})
          </button>
          {overview.servers.map((s) => {
            const active = serverFilter === s.id;
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={active}
                onClick={() => setServerFilter(s.id)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                  active
                    ? 'border-[#2563eb] bg-[#2563eb] text-white shadow-[0_6px_16px_-6px_rgb(37_99_235/0.6)]'
                    : 'border-line/80 bg-surface/80 text-muted hover:border-line-strong hover:text-fg'
                }`}
              >
                <StatusDot status={s.status} size="h-1.5 w-1.5" pulse={false} />
                <span>{fullName(s)}</span>
              </button>
            );
          })}
        </div>
      )}

      {view === 'bays' ? (
        <div key="disks-bays" className="pp-enter">
          <DriveBayView servers={visualServers} thresholds={t} />
        </div>
      ) : view === 'map' ? (
        <div key="disks-map" className="pp-enter">
          <StorageRaidTopology servers={visualServers} thresholds={t} />
        </div>
      ) : (
        <div key="disks-list" className="pp-enter">
          <Card className="mb-6">
            <CardHeader
              icon={Database}
              title="Pool RAID (ZFS)"
              subtitle="I pool con problemi sono mostrati per primi"
            />
            <div className="space-y-4 p-5">
              {sortedPools.map((p) => (
                <PoolCard
                  key={p.serverId + p.node + p.name}
                  pool={p}
                  serverName={p.serverName}
                  serverId={p.serverId}
                />
              ))}
              {!sortedPools.length && <p className="text-sm text-muted">Nessun pool ZFS rilevato.</p>}
            </div>
          </Card>

          {sortedHw.length > 0 && (
            <Card className="mb-6">
              <CardHeader
                icon={CircuitBoard}
                title="RAID hardware e software (mdadm)"
                subtitle="Controller rilevati dall'agent sui nodi"
              />
              <div className="space-y-5 p-5">
                {sortedHw.map((h) => (
                  <HwRaidNode
                    key={h.serverId + h.node}
                    h={h}
                    serverName={h.serverName}
                    serverId={h.serverId}
                    thresholds={t}
                  />
                ))}
              </div>
            </Card>
          )}

          <Card>
            <CardHeader
              icon={HardDrive}
              title="Tutti i dischi"
              subtitle={`${shown.length} di ${disks.length}`}
              right={
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    className="input w-48 py-1.5 text-xs"
                    aria-label="Cerca un disco"
                    placeholder="Cerca modello, seriale, sede…"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                  />
                  <Segmented label="Stato dei dischi" value={filter} onChange={setFilter} options={FILTERS} />
                </div>
              }
            />
            <DiskTable disks={shown} thresholds={t} showServer />
          </Card>
        </div>
      )}
    </>
  );
}
