import { useMemo, useState } from 'react';
import { HardDrive, Database, CircuitBoard, List, Network, LayoutGrid } from 'lucide-react';
import { HwRaidNode, hwNodeStatus } from '../components/hwraid.jsx';
import { StorageRaidTopology } from '../components/StorageRaidTopology.jsx';
import { DriveBayView } from '../components/DriveBayView.jsx';
import { useData } from '../data.jsx';
import {
  Card,
  CardHeader,
  PageHeader,
  Panel,
  RingGauge,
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

      {/* Riepilogo visuale salute dischi e RAID */}
      <div className="mb-5 grid gap-4 sm:grid-cols-2">
        <Panel
          className={`flex items-center justify-between gap-4 p-5 ${failed ? 'border-crit/40 bg-gradient-to-r from-crit/10 via-surface to-surface' : ''}`}
        >
          <div className="flex min-w-0 items-center gap-4">
            <StatusDot status={failed ? 'critical' : 'ok'} size="h-3 w-3" />
            <div className="min-w-0">
              <div className={`text-base font-semibold ${failed ? 'text-crit' : ''}`}>
                {failed
                  ? `${failed} ${failed === 1 ? 'disco richiede' : 'dischi richiedono'} sostituzione`
                  : 'Tutti i dischi sono sani'}
              </div>
              <div className="text-xs text-muted">SMART, temperatura e vita residua SSD/NVMe</div>
            </div>
          </div>
          <RingGauge value={disksPct} size={46} stroke={3.5} invert warn={99} crit={85} />
        </Panel>
        <Panel
          className={`flex items-center justify-between gap-4 p-5 ${badPools ? 'border-crit/40 bg-gradient-to-r from-crit/10 via-surface to-surface' : ''}`}
        >
          <div className="flex min-w-0 items-center gap-4">
            <StatusDot status={badPools ? 'critical' : 'ok'} size="h-3 w-3" />
            <div className="min-w-0">
              <div className={`text-base font-semibold ${badPools ? 'text-crit' : ''}`}>
                {badPools
                  ? `${badPools} array RAID con problemi`
                  : totalRaids
                    ? 'Tutti gli array RAID sono integri'
                    : 'Nessun RAID rilevato'}
              </div>
              <div className="text-xs text-muted">ZFS (mirror / RAIDZ), controller hardware e mdadm</div>
            </div>
          </div>
          {totalRaids > 0 && <RingGauge value={raidPct} size={46} stroke={3.5} invert warn={99} crit={85} />}
        </Panel>
      </div>

      {/* Filtro rapido per server con LED di stato */}
      {overview.servers.length > 1 && (
        <div className="mb-5 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtra per server">
          <button
            type="button"
            aria-pressed={serverFilter === 'all'}
            onClick={() => setServerFilter('all')}
            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              serverFilter === 'all'
                ? 'border-[#2563eb] bg-[#2563eb] text-white shadow-[0_6px_16px_-6px_rgb(37_99_235/0.6)]'
                : 'border-line bg-surface text-muted hover:border-line-strong hover:text-fg'
            }`}
          >
            Tutti i server ({overview.servers.length})
          </button>
          {overview.servers.map((s) => {
            const active = serverFilter === s.id;
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={active}
                onClick={() => setServerFilter(s.id)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'border-[#2563eb] bg-[#2563eb] text-white shadow-[0_6px_16px_-6px_rgb(37_99_235/0.6)]'
                    : 'border-line bg-surface text-muted hover:border-line-strong hover:text-fg'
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
        <DriveBayView servers={visualServers} thresholds={t} />
      ) : view === 'map' ? (
        <StorageRaidTopology servers={visualServers} thresholds={t} />
      ) : (
        <>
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
        </>
      )}
    </>
  );
}
