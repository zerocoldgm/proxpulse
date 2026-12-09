import { useMemo, useState } from 'react';
import { HardDrive, Database, Filter } from 'lucide-react';
import { useData } from '../data.jsx';
import { Card, CardHeader, PageHeader, StatusDot } from '../components/ui.jsx';
import { DiskTable, PoolCard, diskStatus, poolStatus } from '../components/health.jsx';

const FILTERS = [
  { id: 'all', label: 'Tutti' },
  { id: 'problems', label: 'Con problemi' },
  { id: 'ok', label: 'Sani' },
];

export default function Disks() {
  const { overview } = useData();
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');

  const { disks, pools } = useMemo(() => {
    const disks = [];
    const pools = [];
    for (const s of overview?.servers || []) {
      for (const d of s.disks || []) disks.push({ ...d, serverId: s.id, serverName: s.name });
      for (const p of s.pools || []) pools.push({ ...p, serverId: s.id, serverName: s.name });
    }
    return { disks, pools };
  }, [overview]);

  if (!overview) return <p className="text-sm text-muted">Caricamento…</p>;
  const t = overview.thresholds;
  const rank = { critical: 0, warning: 1, pending: 2, ok: 3 };
  const needle = q.trim().toLowerCase();
  const shown = disks
    .filter((d) => {
      const st = diskStatus(d, t);
      if (filter === 'problems' && st === 'ok') return false;
      if (filter === 'ok' && st !== 'ok') return false;
      if (!needle) return true;
      return [d.serverName, d.node, d.devpath, d.model, d.serial, d.vendor].join(' ').toLowerCase().includes(needle);
    })
    .sort((a, b) => rank[diskStatus(a, t)] - rank[diskStatus(b, t)]);
  const sortedPools = [...pools].sort((a, b) => (poolStatus(a) === 'ok') - (poolStatus(b) === 'ok'));
  const failed = disks.filter((d) => diskStatus(d, t) === 'critical').length;
  const badPools = pools.filter((p) => poolStatus(p) !== 'ok').length;

  return (
    <>
      <PageHeader title="Dischi e RAID" subtitle={`${disks.length} dischi fisici e ${pools.length} pool ZFS su ${overview.servers.length} server`} />

      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <Card className="flex items-center gap-4 p-5">
          <StatusDot status={failed ? 'critical' : 'ok'} size="h-3 w-3" />
          <div>
            <div className="text-lg font-semibold">{failed ? `${failed} ${failed === 1 ? 'disco richiede' : 'dischi richiedono'} sostituzione` : 'Tutti i dischi sono sani'}</div>
            <div className="text-xs text-muted">Basato su SMART health e livello di usura SSD</div>
          </div>
        </Card>
        <Card className="flex items-center gap-4 p-5">
          <StatusDot status={badPools ? 'critical' : 'ok'} size="h-3 w-3" />
          <div>
            <div className="text-lg font-semibold">{badPools ? `${badPools} pool RAID con problemi` : pools.length ? 'Tutti i pool RAID sono integri' : 'Nessun pool ZFS'}</div>
            <div className="text-xs text-muted">Stato ridondanza ZFS (mirror / RAIDZ) ed errori di I/O</div>
          </div>
        </Card>
      </div>

      <Card className="mb-6">
        <CardHeader icon={Database} title="Pool RAID (ZFS)" subtitle="I pool con problemi sono mostrati per primi" />
        <div className="space-y-4 p-5">
          {sortedPools.map((p) => (
            <PoolCard key={p.serverId + p.node + p.name} pool={p} serverName={p.serverName} serverId={p.serverId} />
          ))}
          {!pools.length && <p className="text-sm text-muted">Nessun pool ZFS rilevato sui server collegati.</p>}
        </div>
      </Card>

      <Card>
        <CardHeader
          icon={HardDrive}
          title="Dischi fisici"
          subtitle={`${shown.length} di ${disks.length}`}
          right={
            <div className="flex items-center gap-2">
              <input className="input hidden w-56 py-1.5 sm:block" placeholder="Cerca modello, seriale, nodo…" value={q} onChange={(e) => setQ(e.target.value)} />
              <div className="flex rounded-lg border border-line bg-surface-2 p-0.5">
                <Filter className="mx-1.5 my-auto h-3.5 w-3.5 text-faint" />
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setFilter(f.id)}
                    className={`rounded-md px-2.5 py-1 text-xs transition ${filter === f.id ? 'bg-surface-3 text-fg' : 'text-muted hover:text-fg'}`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          }
        />
        <DiskTable disks={shown} thresholds={t} showServer />
      </Card>
    </>
  );
}
