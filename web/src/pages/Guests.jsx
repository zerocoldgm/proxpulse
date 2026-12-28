import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Boxes, CheckCircle2, Cpu, HardDrive, Power, Search, Server } from 'lucide-react';
import { useData } from '../data.jsx';
import { Loading } from '../useApi.jsx';
import {
  Bar,
  Card,
  CardHeader,
  Empty,
  PageHeader,
  Panel,
  ScrollX,
  Segmented,
  StatusBadge,
  StatusDot,
  VisualKpi,
  useTitle,
} from '../components/ui.jsx';
import { bytes, uptime } from '../format.js';
import { guestBackupState } from '../../../shared/health.js';
import { fullName } from '../../../shared/servers.js';

export default function Guests() {
  useTitle('VM e Container');
  const { overview, error } = useData();
  const [query, setQuery] = useState('');
  const [siteFilter, setSiteFilter] = useState('all');
  const [stateFilter, setStateFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');

  const servers = useMemo(() => overview?.servers || [], [overview?.servers]);
  const thresholds = useMemo(() => overview?.thresholds || {}, [overview?.thresholds]);

  const generatedAt = overview?.generatedAt;

  const { allGuests, sites, overcommitNodes } = useMemo(() => {
    const fallbackNowSec = generatedAt ? Date.parse(generatedAt) / 1000 : 0;
    const rows = [];
    const siteSet = new Set();
    const ramAssignedByNode = new Map();
    const nodeMeta = new Map();

    for (const s of servers) {
      if (s.type !== 'pve' || !s.reachable) continue;
      if (s.site) siteSet.add(s.site);
      const nowSec = s.lastCheck ? Date.parse(s.lastCheck) / 1000 : fallbackNowSec;

      for (const n of s.nodes || []) {
        if (n.online && n.maxmem) {
          nodeMeta.set(`${s.id}|${n.name}`, {
            serverId: s.id,
            serverName: fullName(s),
            node: n.name,
            maxmem: n.maxmem,
          });
        }
      }

      const bkByVmid = new Map((s.backups?.guests || []).map((g) => [String(g.vmid), g]));
      const ignored = new Set((s.backupIgnore || []).map(String));

      for (const g of s.guestList || []) {
        const bkInfo = bkByVmid.get(String(g.vmid));
        const bkState = bkInfo
          ? guestBackupState(bkInfo, {
              complete: Boolean(s.backups?.complete),
              ignored: ignored.has(String(g.vmid)),
              thresholds,
              now: nowSec,
            })
          : null;

        if (g.status === 'running' && g.maxmem) {
          const nk = `${s.id}|${g.node}`;
          ramAssignedByNode.set(nk, (ramAssignedByNode.get(nk) || 0) + g.maxmem);
        }

        rows.push({
          ...g,
          serverId: s.id,
          serverName: s.name,
          site: s.site || '',
          bkState,
          key: `${s.id}|${g.type}|${g.vmid}`,
        });
      }
    }

    const overcommit = [];
    for (const [nk, assigned] of ramAssignedByNode) {
      const meta = nodeMeta.get(nk);
      if (meta && assigned > meta.maxmem) {
        overcommit.push({
          ...meta,
          assigned,
          ratio: Math.round((assigned / meta.maxmem) * 100),
        });
      }
    }

    rows.sort(
      (a, b) =>
        (a.status === 'running' ? 0 : 1) - (b.status === 'running' ? 0 : 1) ||
        a.site.localeCompare(b.site, 'it') ||
        (a.vmid ?? 0) - (b.vmid ?? 0),
    );

    return {
      allGuests: rows,
      sites: [...siteSet].sort((a, b) => a.localeCompare(b, 'it')),
      overcommitNodes: overcommit,
    };
  }, [servers, thresholds, generatedAt]);

  if (!overview) return <Loading error={error} />;

  const running = allGuests.filter((g) => g.status === 'running');
  const stopped = allGuests.filter((g) => g.status !== 'running');
  const noBackup = allGuests.filter(
    (g) => g.bkState && (g.bkState.kind === 'nojob' || g.bkState.kind === 'none' || g.bkState.kind === 'old'),
  );

  const q = query.trim().toLowerCase();
  const filtered = allGuests.filter((g) => {
    if (siteFilter !== 'all' && g.site !== siteFilter) return false;
    if (typeFilter !== 'all' && g.type !== typeFilter) return false;
    if (stateFilter === 'running' && g.status !== 'running') return false;
    if (stateFilter === 'stopped' && g.status === 'running') return false;
    if (
      stateFilter === 'nobackup' &&
      !(g.bkState && (g.bkState.kind === 'nojob' || g.bkState.kind === 'none' || g.bkState.kind === 'old'))
    )
      return false;
    if (q) {
      const hay = `${g.vmid} ${g.name} ${g.node} ${g.serverName} ${g.site}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const runningPct = allGuests.length ? Math.round((running.length / allGuests.length) * 100) : 100;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Boxes}
        iconTone="blue"
        title="VM e Container"
        subtitle="Inventario globale in tempo reale di tutte le macchine virtuali e container su tutte le sedi Proxmox VE"
      />

      {/* 4 KPI visuali */}
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <VisualKpi
          icon={Boxes}
          label="Totale VM / CT"
          value={`${allGuests.length}`}
          sub={`${allGuests.filter((g) => g.type === 'qemu').length} VM · ${allGuests.filter((g) => g.type === 'lxc').length} CT`}
          ring={allGuests.length ? runningPct : undefined}
          ringInvert
          status="ok"
        />
        <VisualKpi
          icon={Power}
          label="Accese ora"
          value={`${running.length}`}
          sub={`${stopped.length} spente`}
          status="ok"
          onClick={() => setStateFilter('running')}
        />
        <VisualKpi
          icon={HardDrive}
          label="Backup da verificare"
          value={`${noBackup.length}`}
          sub={noBackup.length ? 'Senza job o backup vecchio' : 'Tutte protette'}
          status={noBackup.length ? 'warning' : 'ok'}
          onClick={() => setStateFilter('nobackup')}
        />
        <VisualKpi
          icon={Cpu}
          label="Overcommit RAM"
          value={overcommitNodes.length ? `${overcommitNodes.length} nodi` : 'Nessuno'}
          sub={
            overcommitNodes.length
              ? `${overcommitNodes[0].node} al ${overcommitNodes[0].ratio}%`
              : 'RAM assegnata entro i limiti'
          }
          status={overcommitNodes.length ? 'warning' : 'ok'}
        />
      </div>

      {/* Avviso overcommit RAM se qualche nodo assegna più RAM di quella fisica */}
      {overcommitNodes.length > 0 && (
        <div className="flex flex-wrap items-start gap-3 rounded-2xl border border-warn/45 bg-warn/[0.06] px-4 py-3.5 text-xs text-fg">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
          <div>
            <strong>Attenzione — Overcommit RAM rilevato:</strong> su{' '}
            {overcommitNodes.map((n, i) => (
              <span key={n.node + n.serverId}>
                {i > 0 && ', '}
                <Link
                  to={`/servers/${n.serverId}`}
                  className="font-semibold text-accent-text hover:underline"
                >
                  {n.node} ({n.serverName})
                </Link>{' '}
                le VM accese chiedono <strong>{bytes(n.assigned)}</strong> su {bytes(n.maxmem)} fisici (
                {n.ratio}%)
              </span>
            ))}
            .
          </div>
        </div>
      )}

      {allGuests.length ? (
        <Card>
          <CardHeader
            icon={Server}
            title={`Tutte le macchine (${filtered.length})`}
            subtitle="Cerca per nome, VMID, sede o nodo"
            right={
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Cerca VM, CT, VMID…"
                    aria-label="Cerca VM o Container"
                    className="input w-44 py-1 pl-8 text-xs sm:w-52"
                  />
                </div>
                {sites.length > 1 && (
                  <select
                    value={siteFilter}
                    onChange={(e) => setSiteFilter(e.target.value)}
                    aria-label="Filtra per sede"
                    className="input w-auto py-1 text-xs"
                  >
                    <option value="all">Tutte le sedi</option>
                    {sites.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            }
          />

          {/* Filtri rapidi stato e tipo */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-2/40 px-5 py-2.5">
            <Segmented
              label="Filtra per stato"
              className="flex-wrap"
              value={stateFilter}
              onChange={setStateFilter}
              options={[
                ['all', `Tutte (${allGuests.length})`],
                ['running', `Accese (${running.length})`],
                ['stopped', `Spente (${stopped.length})`],
                ['nobackup', `Backup (${noBackup.length})`],
              ]}
            />
            <Segmented
              label="Filtra per tipo"
              className="flex-wrap"
              value={typeFilter}
              onChange={setTypeFilter}
              options={[
                ['all', 'VM + CT'],
                ['qemu', 'Solo VM'],
                ['lxc', 'Solo CT'],
              ]}
            />
          </div>

          <ScrollX label="Elenco VM e Container">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-faint">
                  <th className="px-5 py-2.5 font-medium">VM / CT</th>
                  <th className="px-3 py-2.5 font-medium">Sede · Nodo</th>
                  <th className="px-3 py-2.5 font-medium">Stato</th>
                  <th className="px-3 py-2.5 font-medium">CPU</th>
                  <th className="px-3 py-2.5 font-medium">RAM</th>
                  <th className="px-3 py-2.5 text-right font-medium">Disco</th>
                  <th className="px-5 py-2.5 font-medium">Backup</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                {filtered.map((g) => {
                  const isOn = g.status === 'running';
                  const cpuPct = isOn && typeof g.cpu === 'number' ? Math.round(g.cpu * 100) : 0;
                  const memPct = isOn && g.maxmem ? Math.round((g.mem / g.maxmem) * 100) : 0;
                  return (
                    <tr key={g.key} className="transition hover:bg-surface-2/50">
                      <td className="px-5 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted uppercase">
                            {g.type === 'qemu' ? 'VM' : 'CT'}
                          </span>
                          <span className="font-mono text-xs text-muted">{g.vmid}</span>
                          <Link
                            to={`/servers/${g.serverId}`}
                            className="font-semibold text-fg hover:text-accent-text"
                          >
                            {g.name}
                          </Link>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-muted">
                        <Link to={`/servers/${g.serverId}`} className="hover:text-accent-text">
                          {g.site ? `${g.site} · ` : ''}
                          {g.node}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-flex items-center gap-1.5 text-xs">
                          <StatusDot status={isOn ? 'ok' : 'disabled'} size="h-2 w-2" pulse={false} />
                          <span className={isOn ? 'text-fg' : 'text-muted'}>
                            {isOn ? (g.uptime ? `Accesa · ${uptime(g.uptime)}` : 'Accesa') : 'Spenta'}
                          </span>
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        {isOn ? (
                          <div className="flex w-24 items-center gap-2">
                            <Bar value={cpuPct} warn={80} crit={95} />
                            <span className="w-8 text-right font-mono text-xs text-muted">{cpuPct}%</span>
                          </div>
                        ) : (
                          <span className="text-xs text-faint">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {isOn && g.maxmem ? (
                          <div className="w-32">
                            <div className="flex justify-between font-mono text-[10px] text-muted">
                              <span>{bytes(g.mem)}</span>
                              <span>{bytes(g.maxmem)}</span>
                            </div>
                            <Bar value={memPct} warn={85} crit={95} />
                          </div>
                        ) : g.maxmem ? (
                          <span className="font-mono text-xs text-faint">{bytes(g.maxmem)}</span>
                        ) : (
                          <span className="text-xs text-faint">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-xs text-muted">
                        {g.maxdisk ? bytes(g.maxdisk) : '—'}
                      </td>
                      <td className="px-5 py-2.5">
                        {!g.bkState ? (
                          <span className="text-xs text-faint">—</span>
                        ) : g.bkState.status === 'ok' ? (
                          <span className="inline-flex items-center gap-1 text-xs text-ok">
                            <CheckCircle2 className="h-3.5 w-3.5" /> OK
                          </span>
                        ) : g.bkState.status === 'disabled' ? (
                          <span className="text-xs text-faint">Esclusa</span>
                        ) : (
                          <StatusBadge
                            status={g.bkState.status}
                            label={
                              g.bkState.kind === 'nojob'
                                ? 'Nessun job'
                                : g.bkState.kind === 'none'
                                  ? 'Mai salvata'
                                  : 'Vecchio'
                            }
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!filtered.length && (
                  <tr>
                    <td colSpan={7} className="px-5 py-8 text-center text-sm text-muted">
                      Nessuna VM o container corrisponde ai filtri selezionati.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </ScrollX>
        </Card>
      ) : (
        <Panel>
          <Empty icon={Boxes} title="Nessuna VM o container rilevato">
            Appena un server Proxmox VE invia i suoi dati, qui comparirà l'inventario globale di tutte le tue
            VM e container.
          </Empty>
        </Panel>
      )}
    </div>
  );
}
