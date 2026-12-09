import { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { RefreshCw, Cpu, HardDrive, Database, Archive, ListChecks, Boxes, PowerOff, Settings2, Network } from 'lucide-react';
import { api } from '../api.js';
import { useData } from '../data.jsx';
import { Card, CardHeader, StatusBadge, StatusDot, Bar, TypeBadge, Stat, tone } from '../components/ui.jsx';
import { DiskTable, PoolCard, IssueList, diskStatus, poolStatus } from '../components/health.jsx';
import { bytes, pct, uptime, ago, dateTime } from '../format.js';

export default function ServerDetail() {
  const { id } = useParams();
  const { overview, refresh: refreshAll } = useData();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.get(`/servers/${id}`).then(setData).catch((e) => setError(e.message)), [id]);
  useEffect(() => {
    setData(null);
    load();
  }, [load]);
  // si aggiorna insieme alla panoramica
  useEffect(() => {
    if (overview) load();
  }, [overview, load]);

  const forceRefresh = async () => {
    setBusy(true);
    try {
      await api.post(`/servers/${id}/refresh`);
      await Promise.all([load(), refreshAll()]);
    } finally {
      setBusy(false);
    }
  };

  if (error) return <p className="text-sm text-crit">{error}</p>;
  if (!data) return <p className="text-sm text-muted">Caricamento…</p>;
  const { server, snapshot: s, thresholds } = data;
  const status = s?.status || 'pending';

  return (
    <>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <span className={`grid h-12 w-12 place-items-center rounded-2xl border border-line bg-surface-2 ${tone(status).text}`}>
            {server.type === 'pbs' ? <Archive className="h-6 w-6" /> : <Network className="h-6 w-6" />}
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{server.name}</h1>
              <TypeBadge type={server.type} />
              <StatusBadge status={status} />
            </div>
            <p className="mt-1 font-mono text-xs text-muted">
              https://{server.host}:{server.port}
              {s?.version && ` · ${s.version}`}
              {s?.cluster && ` · cluster "${s.cluster.name}" ${s.cluster.quorate ? '(quorum OK)' : '(SENZA QUORUM)'}`}
            </p>
            <p className="mt-0.5 text-xs text-faint">
              Ultimo controllo {ago(s?.lastCheck)}
              {s?.latencyMs !== null && s?.latencyMs !== undefined && ` · latenza API ${s.latencyMs} ms`}
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Link to="/settings" className="btn-ghost">
            <Settings2 className="h-4 w-4" /> Modifica
          </Link>
          <button className="btn-primary" onClick={forceRefresh} disabled={busy}>
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} /> Verifica ora
          </button>
        </div>
      </div>

      {!s ? (
        <Card className="p-6 text-sm text-muted">Primo controllo in corso…</Card>
      ) : !s.reachable ? (
        <Card className="flex items-start gap-4 border-off/40 p-6">
          <PowerOff className="h-6 w-6 shrink-0 text-off" />
          <div>
            <h2 className="font-semibold">Server non raggiungibile</h2>
            <p className="mt-1 text-sm text-muted">{s.error}</p>
            <p className="mt-3 text-xs text-faint">
              Verifica che il server sia acceso, che la porta {server.port} sia raggiungibile da ProxPulse e che il token API sia valido.
            </p>
          </div>
        </Card>
      ) : (
        <Details s={s} thresholds={thresholds} />
      )}
    </>
  );
}

function Details({ s, thresholds }) {
  const failed = s.disks.filter((d) => diskStatus(d, thresholds) === 'critical').length;
  const badPools = s.pools.filter((p) => poolStatus(p) !== 'ok').length;
  const onlineNodes = s.nodes.filter((n) => n.online).length;
  const issues = s.issues.filter((i) => i.severity !== 'info');
  const infos = s.issues.filter((i) => i.severity === 'info' && i.category === 'collector');

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat icon={Cpu} label="Nodi online" value={`${onlineNodes}/${s.nodes.length}`} status={onlineNodes < s.nodes.length ? 'critical' : 'ok'} />
        <Stat icon={HardDrive} label="Dischi" value={failed ? `${failed} ${failed === 1 ? 'guasto' : 'guasti'}` : `${s.disks.length}`} sub={failed ? `su ${s.disks.length}` : 'SMART OK'} status={failed ? 'critical' : 'ok'} />
        <Stat icon={Database} label="Pool ZFS" value={s.pools.length ? (badPools ? `${badPools} con problemi` : `${s.pools.length} ONLINE`) : '—'} status={badPools ? 'critical' : 'ok'} />
        {s.guests ? (
          <Stat icon={Boxes} label="VM / CT attivi" value={`${s.guests.vmRunning + s.guests.ctRunning}`} sub={`${s.guests.vmRunning}/${s.guests.vmTotal} VM · ${s.guests.ctRunning}/${s.guests.ctTotal} CT`} />
        ) : (
          <Stat icon={Archive} label="Datastore" value={s.storages.length} sub={bytes(s.storages.reduce((a, x) => a + (x.used || 0), 0)) + ' utilizzati'} />
        )}
      </div>

      <Card>
        <CardHeader title="Problemi rilevati" subtitle={issues.length ? `${issues.length} segnalazioni` : undefined} />
        <IssueList issues={issues} showServer={false} />
        {infos.length > 0 && (
          <div className="border-t border-line px-5 py-3 text-xs text-muted">
            {infos.map((i, k) => (
              <p key={k}>ℹ️ {i.message}</p>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader icon={Cpu} title="Nodi" subtitle={s.cluster ? `Cluster ${s.cluster.name}` : undefined} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-faint">
                <th className="px-5 py-2.5 font-medium">Nodo</th>
                <th className="px-3 py-2.5 font-medium">Stato</th>
                <th className="px-3 py-2.5 font-medium">CPU</th>
                <th className="px-3 py-2.5 font-medium">Memoria</th>
                <th className="px-5 py-2.5 font-medium">Uptime</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {s.nodes.map((n) => (
                <tr key={n.name}>
                  <td className="px-5 py-3 font-medium">
                    <div className="flex items-center gap-2.5">
                      <StatusDot status={n.online ? 'ok' : 'critical'} />
                      {n.name}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <StatusBadge status={n.online ? 'ok' : 'critical'} label={n.online ? 'Online' : 'Offline'} />
                  </td>
                  <td className="px-3 py-3">
                    {n.online && n.cpu !== null ? (
                      <div className="flex w-40 items-center gap-2">
                        <Bar value={n.cpu * 100} />
                        <span className="w-24 text-right text-xs tabular-nums text-muted">{(n.cpu * 100).toFixed(0)}% · {n.maxcpu} core</span>
                      </div>
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    {n.online && n.maxmem ? (
                      <div className="flex w-56 items-center gap-2">
                        <Bar value={pct(n.mem, n.maxmem)} />
                        <span className="w-32 text-right text-xs tabular-nums text-muted">{bytes(n.mem)} / {bytes(n.maxmem)}</span>
                      </div>
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-muted">{n.online ? uptime(n.uptime) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardHeader icon={Database} title="RAID / Pool ZFS" subtitle="Stato dei pool e di ogni disco che li compone (zpool status)" />
        <div className="space-y-4 p-5">
          {s.pools.length ? (
            s.pools.map((p) => <PoolCard key={p.node + p.name} pool={p} />)
          ) : (
            <p className="text-sm text-muted">
              Nessun pool ZFS rilevato. Se usi un controller RAID hardware, lo stato dell'array non è esposto dalle API Proxmox: vedi la sezione “RAID hardware” nel README.
            </p>
          )}
          {s.ceph && (
            <div className="flex items-center gap-3 rounded-xl border border-line bg-surface-2/40 px-4 py-3 text-sm">
              <span className="font-semibold">Ceph</span>
              <StatusBadge status={s.ceph.health === 'HEALTH_OK' ? 'ok' : s.ceph.health === 'HEALTH_ERR' ? 'critical' : 'warning'} label={s.ceph.health} />
              {s.ceph.checks.length > 0 && <span className="text-xs text-muted">{s.ceph.checks.join(', ')}</span>}
            </div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader icon={HardDrive} title="Dischi fisici" subtitle="Stato SMART e usura per ogni disco" />
        <DiskTable disks={s.disks} thresholds={thresholds} />
      </Card>

      <Card>
        <CardHeader icon={Archive} title={s.type === 'pbs' ? 'Datastore' : 'Storage'} />
        <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3">
          {s.storages.map((x) => {
            const v = pct(x.used, x.total);
            const st = x.error ? 'critical' : !x.active ? 'warning' : v >= thresholds.storageCrit ? 'critical' : v >= thresholds.storageWarn ? 'warning' : 'ok';
            return (
              <div key={x.node + x.name} className="rounded-xl border border-line bg-surface-2/40 p-4">
                <div className="mb-2 flex items-center gap-2">
                  <StatusDot status={st} pulse={false} />
                  <span className="flex-1 truncate font-medium">{x.name}</span>
                  <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-muted">{x.type}</span>
                </div>
                <Bar value={v} warn={thresholds.storageWarn} crit={thresholds.storageCrit} />
                <div className="mt-1.5 flex justify-between text-xs text-muted">
                  <span>{bytes(x.used)} / {bytes(x.total)}</span>
                  <span className="tabular-nums">{v.toFixed(0)}%</span>
                </div>
                <p className="mt-1 text-[11px] text-faint">
                  {x.shared ? 'condiviso' : `nodo ${x.node}`}
                  {x.estimatedFull ? ` · pieno stimato ${dateTime(x.estimatedFull).split(',')[0]}` : ''}
                  {x.error ? ` · ${x.error}` : ''}
                </p>
              </div>
            );
          })}
          {!s.storages.length && <p className="text-sm text-muted">Nessuno storage.</p>}
        </div>
      </Card>

      <Card>
        <CardHeader icon={ListChecks} title="Task falliti recenti" subtitle={s.type === 'pbs' ? 'Backup, verifiche, sync, garbage collection' : 'Backup (vzdump) e altre operazioni del cluster'} />
        {s.failedTasks.length ? (
          <ul className="divide-y divide-line/70">
            {s.failedTasks.slice(0, 15).map((t, i) => (
              <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-sm">
                <span className="font-mono text-xs text-warn">{t.type}</span>
                <span className="text-muted">{t.id}</span>
                <span className="flex-1 truncate text-fg/90">{t.status}</span>
                <span className="text-xs text-faint">{t.node} · {dateTime(t.starttime)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 py-6 text-sm text-muted">Nessun task fallito.</p>
        )}
      </Card>
    </div>
  );
}
