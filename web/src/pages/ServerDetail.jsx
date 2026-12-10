import { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  RefreshCw,
  Cpu,
  HardDrive,
  Database,
  Archive,
  ListChecks,
  Boxes,
  PowerOff,
  Settings2,
  Network,
  CircuitBoard,
  Plug,
  Wrench,
  MapPin,
} from 'lucide-react';
import AgentModal from '../components/AgentModal.jsx';
import { HwRaidNode } from '../components/hwraid.jsx';
import { BackupsCard } from '../components/backups.jsx';
import { TrendsCard } from '../components/trends.jsx';
import { api } from '../api.js';
import { useData } from '../data.jsx';
import {
  Card,
  CardHeader,
  StatusBadge,
  StatusDot,
  Bar,
  TypeBadge,
  Stat,
  tone,
  MaintenanceBadge,
} from '../components/ui.jsx';
import { DiskTable, PoolCard, IssueList, diskStatus, poolStatus } from '../components/health.jsx';
import { bytes, pct, uptime, ago, dateTime, until } from '../format.js';

const DURATIONS = [
  [30, '30 minuti'],
  [60, '1 ora'],
  [120, '2 ore'],
  [240, '4 ore'],
  [480, '8 ore'],
  [1440, '24 ore'],
];

/** Pulsante "Manutenzione": silenzia le notifiche del server per il tempo scelto. */
function MaintenanceButton({ serverId, active, onChange }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const call = async (fn) => {
    setError('');
    try {
      await fn();
      setOpen(false);
      onChange();
    } catch (err) {
      setError(err.message);
    }
  };
  if (active)
    return (
      <button
        className="btn-ghost"
        onClick={() => call(() => api.del(`/servers/${serverId}/maintenance`))}
        title="Riattiva subito le notifiche"
      >
        <Wrench className="h-4 w-4" /> Termina manutenzione
      </button>
    );
  return (
    <div className="relative">
      <button className="btn-ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Wrench className="h-4 w-4" /> Manutenzione
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-2 w-64 rounded-xl border border-line bg-surface p-2 shadow-xl">
          <p className="px-2 pb-2 pt-1 text-xs text-muted">
            Silenzia le notifiche di questo server. I problemi ancora presenti alla fine ti verranno
            notificati.
          </p>
          {DURATIONS.map(([minutes, label]) => (
            <button
              key={minutes}
              className="block w-full rounded-lg px-3 py-1.5 text-left text-sm hover:bg-surface-2"
              onClick={() => call(() => api.post(`/servers/${serverId}/maintenance`, { minutes }))}
            >
              {label}
            </button>
          ))}
          {error && <p className="px-2 pt-1 text-xs text-crit">{error}</p>}
        </div>
      )}
    </div>
  );
}

export default function ServerDetail() {
  const { id } = useParams();
  const { overview, refresh: refreshAll } = useData();
  // la risposta è legata all'id: cambiando server non si mostra il vecchio
  const [loaded, setLoaded] = useState(null);
  const data = loaded?.id === id ? loaded.data : null;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);

  const load = useCallback(
    () =>
      api
        .get(`/servers/${id}`)
        .then((d) => setLoaded({ id, data: d }))
        .catch((e) => setError(e.message)),
    [id],
  );
  // carica all'apertura e si aggiorna insieme alla panoramica
  useEffect(() => {
    load();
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
  const { server, snapshot: s, thresholds, maintenance } = data;
  const status = s?.status || 'pending';

  return (
    <>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <span
            className={`grid h-12 w-12 place-items-center rounded-2xl border border-line bg-surface-2 ${tone(status).text}`}
          >
            {server.type === 'pbs' ? <Archive className="h-6 w-6" /> : <Network className="h-6 w-6" />}
          </span>
          <div>
            {server.site && (
              <p className="mb-0.5 flex items-center gap-1 text-xs text-muted">
                <MapPin className="h-3 w-3" /> {server.site}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{server.name}</h1>
              <TypeBadge type={server.type} />
              <StatusBadge status={status} />
              <MaintenanceBadge untilIso={maintenance?.until} />
            </div>
            <p className="mt-1 font-mono text-xs text-muted">
              {server.mode === 'agent' ? 'collegato tramite agent' : `https://${server.host}:${server.port}`}
              {s?.version && ` · ${s.version}`}
              {s?.cluster &&
                ` · cluster "${s.cluster.name}" ${s.cluster.quorate ? '(quorum OK)' : '(SENZA QUORUM)'}`}
            </p>
            <p className="mt-0.5 text-xs text-faint">
              {server.mode === 'agent'
                ? s?.lastReportAt
                  ? `Dati ricevuti ${ago(s.lastReportAt)}`
                  : "In attesa del primo invio dell'agent"
                : `Ultimo controllo ${ago(s?.lastCheck)}${s?.latencyMs != null ? ` · latenza API ${s.latencyMs} ms` : ''}`}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <MaintenanceButton
            serverId={server.id}
            active={Boolean(maintenance)}
            onChange={() => Promise.all([load(), refreshAll()])}
          />
          <button className="btn-ghost" onClick={() => setAgentOpen(true)}>
            <CircuitBoard className="h-4 w-4" /> {server.mode === 'agent' ? 'Collega nodi' : 'Agent RAID'}
          </button>
          <Link to="/settings" className="btn-ghost">
            <Settings2 className="h-4 w-4" /> Modifica
          </Link>
          <button className="btn-primary" onClick={forceRefresh} disabled={busy}>
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} /> Verifica ora
          </button>
        </div>
      </div>

      {maintenance && (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-info/30 bg-info/10 px-4 py-3 text-sm text-info">
          <Wrench className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Server in manutenzione fino alle {until(maintenance.until)}: le notifiche sono silenziate. I
            problemi ancora presenti alla fine ti verranno notificati.
          </span>
        </div>
      )}
      {!s ? (
        <Card className="p-6 text-sm text-muted">Primo controllo in corso…</Card>
      ) : !s.reachable ? (
        <div className="space-y-6">
          <Card className="flex items-start gap-4 border-off/40 p-6">
            <PowerOff className="h-6 w-6 shrink-0 text-off" />
            <div>
              <h2 className="font-semibold">Server non raggiungibile</h2>
              <p className="mt-1 text-sm text-muted">{s.error}</p>
              <p className="mt-3 text-xs text-faint">
                Verifica che il server sia acceso, che la porta {server.port} sia raggiungibile da ProxPulse e
                che il token API sia valido.
              </p>
            </div>
          </Card>
          {s.hwraid?.length > 0 && <HwCard s={s} onAgent={() => setAgentOpen(true)} />}
        </div>
      ) : (
        <Details
          s={s}
          thresholds={thresholds}
          hwCard={<HwCard s={s} onAgent={() => setAgentOpen(true)} />}
          backupsCard={<BackupsCard s={s} server={server} thresholds={thresholds} onChange={load} />}
          trendsCard={<TrendsCard serverId={server.id} />}
        />
      )}
      {agentOpen && (
        <AgentModal
          server={server}
          onClose={() => {
            setAgentOpen(false);
            load();
          }}
        />
      )}
    </>
  );
}

function HwCard({ s, onAgent }) {
  const nodes = s.hwraid || [];
  return (
    <Card>
      <CardHeader
        icon={CircuitBoard}
        title="RAID hardware e mdadm"
        subtitle={
          nodes.length
            ? `Dati inviati dall'agent da ${nodes.length} ${nodes.length === 1 ? 'nodo' : 'nodi'}`
            : 'Controller PERC, MegaRAID, Smart Array, Adaptec e RAID software'
        }
        right={
          <button
            className={nodes.length ? 'btn-ghost py-1.5 text-xs' : 'btn-primary py-1.5 text-xs'}
            onClick={onAgent}
          >
            <Plug className="h-3.5 w-3.5" /> {nodes.length ? 'Gestisci agent' : 'Collega agent'}
          </button>
        }
      />
      {nodes.length ? (
        <div className="space-y-4 p-5">
          {nodes.map((h) => (
            <HwRaidNode key={h.node} h={h} />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3 p-5 text-sm text-muted sm:flex-row sm:items-center">
          <p className="flex-1">
            Se questo server ha un controller RAID hardware (o usa mdadm), collega l'agent: basta incollare un
            comando nella shell del nodo. Con ZFS non serve, lo stato è già nella sezione sopra.
          </p>
          <button className="btn-primary shrink-0" onClick={onAgent}>
            <Plug className="h-4 w-4" /> Collega agent
          </button>
        </div>
      )}
    </Card>
  );
}

function Details({ s, thresholds, hwCard, backupsCard, trendsCard }) {
  const failed =
    s.disks.filter((d) => diskStatus(d, thresholds) === 'critical').length +
    (s.hwraid || []).reduce((n, h) => n + h.drives.filter((d) => d.health === 'critical').length, 0);
  const badPools =
    s.pools.filter((p) => poolStatus(p) !== 'ok').length +
    (s.hwraid || []).reduce((n, h) => n + h.arrays.filter((a) => a.health !== 'ok').length, 0);
  const hwArrays = (s.hwraid || []).reduce((n, h) => n + h.arrays.length, 0);
  const onlineNodes = s.nodes.filter((n) => n.online).length;
  const issues = s.issues.filter((i) => i.severity !== 'info');
  const infos = s.issues.filter((i) => i.severity === 'info' && i.category === 'collector');

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat
          icon={Cpu}
          label="Nodi online"
          value={`${onlineNodes}/${s.nodes.length}`}
          status={onlineNodes < s.nodes.length ? 'critical' : 'ok'}
        />
        <Stat
          icon={HardDrive}
          label="Dischi"
          value={failed ? `${failed} ${failed === 1 ? 'guasto' : 'guasti'}` : `${s.disks.length}`}
          sub={failed ? `su ${s.disks.length}` : 'SMART OK'}
          status={failed ? 'critical' : 'ok'}
        />
        <Stat
          icon={Database}
          label="RAID (ZFS + hardware)"
          value={
            s.pools.length + hwArrays
              ? badPools
                ? `${badPools} con problemi`
                : `${s.pools.length + hwArrays} OK`
              : '—'
          }
          sub={`${s.pools.length} pool ZFS · ${hwArrays} array hardware`}
          status={badPools ? 'critical' : 'ok'}
        />
        {s.guests ? (
          <Stat
            icon={Boxes}
            label="VM / CT attivi"
            value={`${s.guests.vmRunning + s.guests.ctRunning}`}
            sub={`${s.guests.vmRunning}/${s.guests.vmTotal} VM · ${s.guests.ctRunning}/${s.guests.ctTotal} CT`}
          />
        ) : (
          <Stat
            icon={Archive}
            label="Datastore"
            value={s.storages.length}
            sub={bytes(s.storages.reduce((a, x) => a + (x.used || 0), 0)) + ' utilizzati'}
          />
        )}
      </div>

      <Card>
        <CardHeader
          title="Problemi rilevati"
          subtitle={issues.length ? `${issues.length} segnalazioni` : undefined}
        />
        <IssueList issues={issues} showServer={false} />
        {infos.length > 0 && (
          <div className="border-t border-line px-5 py-3 text-xs text-muted">
            {infos.map((i, k) => (
              <p key={k}>ℹ️ {i.message}</p>
            ))}
          </div>
        )}
      </Card>

      {backupsCard}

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
                    <StatusBadge
                      status={n.online ? 'ok' : 'critical'}
                      label={n.online ? 'Online' : 'Offline'}
                    />
                  </td>
                  <td className="px-3 py-3">
                    {n.online && n.cpu !== null ? (
                      <div className="flex w-40 items-center gap-2">
                        <Bar value={n.cpu * 100} />
                        <span className="w-24 text-right text-xs tabular-nums text-muted">
                          {(n.cpu * 100).toFixed(0)}% · {n.maxcpu} core
                        </span>
                      </div>
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    {n.online && n.maxmem ? (
                      <div className="flex w-56 items-center gap-2">
                        <Bar value={pct(n.mem, n.maxmem)} />
                        <span className="w-32 text-right text-xs tabular-nums text-muted">
                          {bytes(n.mem)} / {bytes(n.maxmem)}
                        </span>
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
        <CardHeader
          icon={Database}
          title="RAID / Pool ZFS"
          subtitle="Stato dei pool e di ogni disco che li compone (zpool status)"
        />
        <div className="space-y-4 p-5">
          {s.pools.length ? (
            s.pools.map((p) => <PoolCard key={p.node + p.name} pool={p} />)
          ) : (
            <p className="text-sm text-muted">
              Nessun pool ZFS rilevato. Se usi un controller RAID hardware, collega l'agent: trovi lo stato
              nella sezione “RAID hardware” qui sotto.
            </p>
          )}
          {s.ceph && (
            <div className="flex items-center gap-3 rounded-xl border border-line bg-surface-2/40 px-4 py-3 text-sm">
              <span className="font-semibold">Ceph</span>
              <StatusBadge
                status={
                  s.ceph.health === 'HEALTH_OK'
                    ? 'ok'
                    : s.ceph.health === 'HEALTH_ERR'
                      ? 'critical'
                      : 'warning'
                }
                label={s.ceph.health}
              />
              {s.ceph.checks.length > 0 && (
                <span className="text-xs text-muted">{s.ceph.checks.join(', ')}</span>
              )}
            </div>
          )}
        </div>
      </Card>

      {hwCard}

      <Card>
        <CardHeader
          icon={HardDrive}
          title="Dischi fisici"
          subtitle="Stato SMART e usura per ogni disco visto da Proxmox"
        />
        <DiskTable disks={s.disks} thresholds={thresholds} />
      </Card>

      <Card>
        <CardHeader icon={Archive} title={s.type === 'pbs' ? 'Datastore' : 'Storage'} />
        <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3">
          {s.storages.map((x) => {
            const v = pct(x.used, x.total);
            const st = x.error
              ? 'critical'
              : !x.active
                ? 'warning'
                : v >= thresholds.storageCrit
                  ? 'critical'
                  : v >= thresholds.storageWarn
                    ? 'warning'
                    : 'ok';
            const fc = (s.forecasts || []).find((f) => f.name === x.name && (!f.node || f.node === x.node));
            return (
              <div key={x.node + x.name} className="rounded-xl border border-line bg-surface-2/40 p-4">
                <div className="mb-2 flex items-center gap-2">
                  <StatusDot status={st} pulse={false} />
                  <span className="flex-1 truncate font-medium">{x.name}</span>
                  <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-muted">
                    {x.type}
                  </span>
                </div>
                <Bar value={v} warn={thresholds.storageWarn} crit={thresholds.storageCrit} />
                <div className="mt-1.5 flex justify-between text-xs text-muted">
                  <span>
                    {bytes(x.used)} / {bytes(x.total)}
                  </span>
                  <span className="tabular-nums">{v.toFixed(0)}%</span>
                </div>
                <p className="mt-1 text-[11px] text-faint">
                  {x.shared ? 'condiviso' : `nodo ${x.node}`}
                  {fc && fc.key.startsWith('st|') && fc.daysToFull <= 90
                    ? ` · pieno tra ~${fc.daysToFull} giorni`
                    : x.estimatedFull
                      ? ` · pieno stimato ${dateTime(x.estimatedFull).split(',')[0]}`
                      : ''}
                  {x.error ? ` · ${x.error}` : ''}
                </p>
              </div>
            );
          })}
          {!s.storages.length && <p className="text-sm text-muted">Nessuno storage.</p>}
        </div>
      </Card>

      {trendsCard}

      <Card>
        <CardHeader
          icon={ListChecks}
          title="Task falliti recenti"
          subtitle={
            s.type === 'pbs'
              ? 'Backup, verifiche, sync, garbage collection'
              : 'Backup (vzdump) e altre operazioni del cluster'
          }
        />
        {s.failedTasks.length ? (
          <ul className="divide-y divide-line/70">
            {s.failedTasks.slice(0, 15).map((t, i) => (
              <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-sm">
                <span className="font-mono text-xs text-warn">{t.type}</span>
                <span className="text-muted">{t.id}</span>
                <span className="flex-1 truncate text-fg/90">{t.status}</span>
                <span className="text-xs text-faint">
                  {t.node} · {dateTime(t.starttime)}
                </span>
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
