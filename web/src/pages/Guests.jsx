import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Box,
  Boxes,
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  HardDrive,
  LayoutGrid,
  List,
  Monitor,
  Network,
  Power,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useData } from '../data.jsx';
import { Loading } from '../useApi.jsx';
import {
  Bar,
  Card,
  CardHeader,
  Empty,
  MetricStrip,
  PageHeader,
  Panel,
  RingGauge,
  ScrollX,
  Segmented,
  StatusBadge,
  StatusDot,
  ViewSwitch,
  useTitle,
} from '../components/ui.jsx';
import { Drawer } from '../components/Drawer.jsx';
import { GuestTopologyMap } from '../components/GuestTopologyMap.jsx';
import { bytes, uptime } from '../format.js';
import { guestBackupState } from '../../../shared/health.js';
import { fullName } from '../../../shared/servers.js';

function backupPillInfo(bkState) {
  if (!bkState) return null;
  if (bkState.status === 'ok') return { tone: 'ok', label: 'Backup OK', icon: ShieldCheck };
  if (bkState.status === 'disabled') return { tone: 'muted', label: 'Esclusa', icon: null };
  if (bkState.kind === 'nojob') return { tone: 'critical', label: 'Nessun job', icon: ShieldAlert };
  if (bkState.kind === 'none') return { tone: 'critical', label: 'Mai salvata', icon: ShieldAlert };
  return {
    tone: bkState.status === 'critical' ? 'critical' : 'warning',
    label: 'Backup vecchio',
    icon: ShieldAlert,
  };
}

export default function Guests() {
  useTitle('VM e Container');
  const { overview, error } = useData();
  const [view, setView] = useState('grid');
  const [query, setQuery] = useState('');
  const [siteFilter, setSiteFilter] = useState('all');
  const [stateFilter, setStateFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [selectedGuest, setSelectedGuest] = useState(/** @type {any | null} */ (null));

  const servers = useMemo(() => overview?.servers || [], [overview?.servers]);
  const thresholds = useMemo(() => overview?.thresholds || {}, [overview?.thresholds]);
  const generatedAt = overview?.generatedAt;

  const { allGuests, sites, overcommitNodes, nodeInfoMap } = useMemo(() => {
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
        nodeMeta.set(`${s.id}|${n.name}`, {
          serverId: s.id,
          serverName: fullName(s),
          site: s.site || '',
          guiUrl: s.guiUrl || '',
          node: n.name,
          online: Boolean(n.online),
          cpu: n.cpu,
          maxcpu: n.maxcpu || 0,
          mem: n.mem || 0,
          maxmem: n.maxmem || 0,
        });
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
          fullServerName: fullName(s),
          guiUrl: s.guiUrl || '',
          site: s.site || '',
          bkState,
          key: `${s.id}|${g.type}|${g.vmid}`,
        });
      }
    }

    const overcommit = [];
    for (const [nk, assigned] of ramAssignedByNode) {
      const meta = nodeMeta.get(nk);
      if (meta && meta.maxmem && assigned > meta.maxmem) {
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
      nodeInfoMap: nodeMeta,
    };
  }, [servers, thresholds, generatedAt]);

  const running = useMemo(() => allGuests.filter((g) => g.status === 'running'), [allGuests]);
  const stopped = useMemo(() => allGuests.filter((g) => g.status !== 'running'), [allGuests]);
  const noBackup = useMemo(
    () =>
      allGuests.filter(
        (g) =>
          g.bkState && (g.bkState.kind === 'nojob' || g.bkState.kind === 'none' || g.bkState.kind === 'old'),
      ),
    [allGuests],
  );

  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      allGuests.filter((g) => {
        if (siteFilter !== 'all' && g.site !== siteFilter) return false;
        if (typeFilter !== 'all' && g.type !== typeFilter) return false;
        if (stateFilter === 'running' && g.status !== 'running') return false;
        if (stateFilter === 'stopped' && g.status === 'running') return false;
        if (
          stateFilter === 'nobackup' &&
          !(
            g.bkState &&
            (g.bkState.kind === 'nojob' || g.bkState.kind === 'none' || g.bkState.kind === 'old')
          )
        )
          return false;
        if (q) {
          const hay = `${g.vmid} ${g.name} ${g.node} ${g.serverName} ${g.site}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      }),
    [allGuests, siteFilter, typeFilter, stateFilter, q],
  );

  // Raggruppamento visuale per Nodo Proxmox con statistiche live della macchina fisica
  const nodeGroups = useMemo(() => {
    const map = new Map();
    for (const g of filtered) {
      const key = `${g.serverId}|${g.node}`;
      if (!map.has(key)) {
        const meta = nodeInfoMap.get(key);
        map.set(key, {
          key,
          serverId: g.serverId,
          serverName: g.fullServerName,
          site: g.site,
          node: g.node,
          guiUrl: g.guiUrl,
          nodeOnline: meta ? meta.online : true,
          nodeCpu: meta?.cpu ?? null,
          nodeMem: meta?.mem ?? 0,
          nodeMaxMem: meta?.maxmem ?? 0,
          assignedRam: 0,
          runningCount: 0,
          guests: [],
        });
      }
      const grp = map.get(key);
      grp.guests.push(g);
      if (g.status === 'running') {
        grp.runningCount++;
        if (g.maxmem) grp.assignedRam += g.maxmem;
      }
    }
    return [...map.values()]
      .map((grp) => ({
        ...grp,
        overcommit: grp.nodeMaxMem > 0 && grp.assignedRam > grp.nodeMaxMem,
        overcommitPct: grp.nodeMaxMem > 0 ? Math.round((grp.assignedRam / grp.nodeMaxMem) * 100) : 0,
      }))
      .sort((a, b) => a.site.localeCompare(b.site, 'it') || a.node.localeCompare(b.node, 'it'));
  }, [filtered, nodeInfoMap]);

  if (!overview) return <Loading error={error} />;

  const runningPct = allGuests.length ? Math.round((running.length / allGuests.length) * 100) : 100;

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Boxes}
        iconTone="blue"
        title="VM e Container"
        subtitle="Vista visuale in tempo reale di macchine virtuali e container Proxmox VE"
        right={
          <ViewSwitch
            label="Modalità VM e Container"
            value={view}
            onChange={setView}
            options={[
              { id: 'grid', label: 'Griglia visuale', icon: LayoutGrid },
              { id: 'map', label: 'Mappa Nodi', icon: Network },
              { id: 'table', label: 'Tabella', icon: List },
            ]}
          />
        }
      />

      {/* Striscia telemetrica compatta: le VM visuali occupano subito lo schermo */}
      <MetricStrip
        ariaLabel="Riepilogo VM e Container"
        items={[
          {
            icon: Boxes,
            label: 'Totale VM / CT',
            value: `${allGuests.length}`,
            sub: `${allGuests.filter((g) => g.type === 'qemu').length} VM · ${allGuests.filter((g) => g.type === 'lxc').length} CT`,
            ring: allGuests.length ? runningPct : undefined,
            ringInvert: true,
            status: 'ok',
            active: stateFilter === 'all',
            onClick: () => setStateFilter('all'),
          },
          {
            icon: Power,
            label: 'Accese ora',
            value: `${running.length}`,
            sub: `${stopped.length} spente`,
            status: 'ok',
            active: stateFilter === 'running',
            onClick: () => setStateFilter('running'),
          },
          {
            icon: HardDrive,
            label: 'Backup da verificare',
            value: `${noBackup.length}`,
            sub: noBackup.length ? 'Senza job o vecchio' : 'Tutte protette',
            status: noBackup.length ? 'warning' : 'ok',
            active: stateFilter === 'nobackup',
            onClick: () => setStateFilter('nobackup'),
          },
          {
            icon: Cpu,
            label: 'Overcommit RAM',
            value: overcommitNodes.length ? `${overcommitNodes.length} nodi` : 'Nessuno',
            sub: overcommitNodes.length
              ? `${overcommitNodes[0].node} al ${overcommitNodes[0].ratio}%`
              : 'Entro i limiti',
            status: overcommitNodes.length ? 'warning' : 'ok',
          },
        ]}
      />

      {/* Avviso overcommit RAM compatto */}
      {overcommitNodes.length > 0 && (
        <div className="card relative overflow-hidden px-4 py-2.5 text-xs text-fg">
          <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-warn" />
          <div className="flex flex-wrap items-center gap-2 pl-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-warn" />
            <span>
              <strong>Overcommit RAM:</strong> su{' '}
              {overcommitNodes.map((n, i) => (
                <span key={n.node + n.serverId}>
                  {i > 0 && ', '}
                  <Link
                    to={`/servers/${n.serverId}`}
                    className="font-semibold text-accent-text hover:underline"
                  >
                    {n.node} ({n.serverName})
                  </Link>{' '}
                  <strong>{bytes(n.assigned)}</strong> / {bytes(n.maxmem)} ({n.ratio}%)
                </span>
              ))}
            </span>
          </div>
        </div>
      )}

      {allGuests.length ? (
        <>
          {/* Barra filtri leggera senza box ridondante */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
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

            <div className="flex flex-wrap items-center gap-2">
              {sites.length > 1 && (
                <select
                  value={siteFilter}
                  onChange={(e) => setSiteFilter(e.target.value)}
                  aria-label="Filtra per sede"
                  className="input w-auto rounded-full py-1.5 text-xs"
                >
                  <option value="all">Tutte le sedi</option>
                  {sites.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              )}
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Cerca VM, CT, VMID…"
                  aria-label="Cerca VM o Container"
                  className="input w-44 rounded-full py-1.5 pl-8 text-xs sm:w-52"
                />
              </div>
            </div>
          </div>

          {!filtered.length ? (
            <Panel>
              <Empty icon={Boxes} title="Nessuna VM o container trovata">
                Prova a cambiare i filtri o la ricerca qui sopra.
              </Empty>
            </Panel>
          ) : view === 'map' ? (
            <div key="guests-map" className="pp-enter">
              <GuestTopologyMap nodeGroups={nodeGroups} onSelectGuest={setSelectedGuest} />
            </div>
          ) : view === 'grid' ? (
            /* VISTA 1 (PREDEFINITA): GRIGLIA VISUALE RAGGRUPPATA PER NODO */
            <div key="guests-grid" className="pp-enter space-y-5">
              {nodeGroups.map((ng) => {
                const nodeCpuPct =
                  ng.nodeOnline && typeof ng.nodeCpu === 'number' ? Math.round(ng.nodeCpu * 100) : 0;
                const nodeMemPct =
                  ng.nodeOnline && ng.nodeMaxMem ? Math.round((ng.nodeMem / ng.nodeMaxMem) * 100) : 0;
                return (
                  <section
                    key={ng.key}
                    aria-label={`Macchine sul nodo ${ng.node}`}
                    className="card overflow-hidden"
                  >
                    {/* Header visuale del nodo fisico con carico CPU/RAM e badge overcommit */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3.5">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-accent/35 bg-accent/15 text-accent-text">
                          <Server className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusDot
                              status={ng.nodeOnline ? 'ok' : 'critical'}
                              size="h-2 w-2"
                              pulse={false}
                            />
                            <h2 className="truncate text-sm font-bold text-fg">
                              {ng.site ? `${ng.site} · ` : ''}
                              {ng.node}
                            </h2>
                            <span className="rounded-full border border-line bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-muted">
                              {ng.runningCount}/{ng.guests.length} accese
                            </span>
                            {ng.overcommit && (
                              <StatusBadge status="warning" label={`RAM ${ng.overcommitPct}%`} />
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-muted">
                            <span>CPU nodo {nodeCpuPct}%</span>
                            {ng.nodeMaxMem > 0 && (
                              <span>
                                RAM nodo {nodeMemPct}% ({bytes(ng.nodeMem)} / {bytes(ng.nodeMaxMem)})
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {ng.guiUrl && (
                          <a
                            href={ng.guiUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="btn-ghost px-2.5 py-1.5 text-xs"
                          >
                            <ExternalLink className="h-3.5 w-3.5" /> GUI
                          </a>
                        )}
                        <Link to={`/servers/${ng.serverId}`} className="btn-ghost px-2.5 py-1.5 text-xs">
                          Apri server <ArrowUpRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    </div>

                    {/* Griglia di schede visuali per ogni VM / CT */}
                    <div className="topo-canvas grid gap-3.5 p-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                      {ng.guests.map((g) => {
                        const isOn = g.status === 'running';
                        const isVm = g.type === 'qemu';
                        const cpuPct = isOn && typeof g.cpu === 'number' ? Math.round(g.cpu * 100) : 0;
                        const memPct = isOn && g.maxmem ? Math.round((g.mem / g.maxmem) * 100) : 0;
                        const bk = backupPillInfo(g.bkState);
                        const BkIcon = bk?.icon;

                        return (
                          <button
                            key={g.key}
                            type="button"
                            onClick={() => setSelectedGuest(g)}
                            className={`group flex flex-col justify-between gap-3 rounded-2xl border p-4 text-left transition-all ${
                              isOn
                                ? 'border-line bg-surface/95 hover:-translate-y-0.5 hover:border-accent/60 hover:shadow-[0_10px_28px_-12px_rgb(59_130_246/0.55)]'
                                : 'border-line/80 bg-surface-2/40 hover:border-line-strong'
                            }`}
                          >
                            {/* Riga 1: Icona VM/CT + Nome + VMID + LED */}
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <span
                                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl border ${
                                    !isOn
                                      ? 'border-line bg-surface-3 text-faint'
                                      : isVm
                                        ? 'border-accent/40 bg-gradient-to-br from-[#2563eb]/25 to-[#1d4ed8]/10 text-accent-text'
                                        : 'border-info/40 bg-gradient-to-br from-[#06b6d4]/25 to-[#0284c7]/10 text-info'
                                  }`}
                                >
                                  {isVm ? <Monitor className="h-4 w-4" /> : <Box className="h-4 w-4" />}
                                </span>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate text-sm font-bold text-fg group-hover:text-accent-text">
                                      {g.name}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 font-mono text-[10px] text-muted">
                                    <span>{isVm ? 'VM' : 'CT'}</span>
                                    <span>·</span>
                                    <span>#{g.vmid}</span>
                                    {isOn && g.uptime > 0 && (
                                      <>
                                        <span>·</span>
                                        <span className="text-faint">{uptime(g.uptime)}</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                              <StatusDot status={isOn ? 'ok' : 'disabled'} size="h-2.5 w-2.5" pulse={false} />
                            </div>

                            {/* Riga 2: Indicatori circolari CPU & RAM dal vivo (o specifiche se spenta) */}
                            {isOn ? (
                              <div className="grid grid-cols-2 gap-2">
                                <div className="flex items-center gap-2.5 rounded-xl border border-line/80 bg-surface-2/60 p-2.5">
                                  <RingGauge value={cpuPct} size={36} stroke={3.5} warn={80} crit={95} />
                                  <div className="min-w-0">
                                    <div className="text-[10px] font-semibold uppercase text-faint">CPU</div>
                                    <div className="font-mono text-xs font-bold text-fg">{cpuPct}%</div>
                                    <div className="truncate font-mono text-[10px] text-muted">
                                      {g.maxcpu || '?'} vCPU
                                    </div>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2.5 rounded-xl border border-line/80 bg-surface-2/60 p-2.5">
                                  <RingGauge value={memPct} size={36} stroke={3.5} warn={85} crit={95} />
                                  <div className="min-w-0">
                                    <div className="text-[10px] font-semibold uppercase text-faint">RAM</div>
                                    <div className="font-mono text-xs font-bold text-fg">{memPct}%</div>
                                    <div className="truncate font-mono text-[10px] text-muted">
                                      {g.maxmem ? bytes(g.maxmem) : '—'}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-center justify-between rounded-xl border border-line/60 bg-surface-2/40 px-3 py-2.5 text-xs text-muted">
                                <span className="font-medium text-muted">Macchina spenta</span>
                                <span className="font-mono text-[11px]">
                                  {g.maxcpu || '?'} vCPU · {g.maxmem ? bytes(g.maxmem) : '—'}
                                </span>
                              </div>
                            )}

                            {/* Riga 3: Disco + Scudo Backup */}
                            <div className="flex items-center justify-between gap-2 border-t border-line/70 pt-2.5 text-[11px]">
                              <span className="inline-flex items-center gap-1 font-mono text-muted">
                                <HardDrive className="h-3 w-3 text-faint" />
                                {g.maxdisk ? bytes(g.maxdisk) : '—'}
                              </span>
                              {bk && (
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                    bk.tone === 'ok'
                                      ? 'border-ok/35 bg-ok/10 text-ok'
                                      : bk.tone === 'critical'
                                        ? 'border-crit/40 bg-crit/10 text-crit'
                                        : bk.tone === 'warning'
                                          ? 'border-warn/40 bg-warn/10 text-warn'
                                          : 'border-line bg-surface-3 text-faint'
                                  }`}
                                >
                                  {BkIcon && <BkIcon className="h-3 w-3" />}
                                  {bk.label}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            /* VISTA 3: TABELLA COMPATTA */
            <Card>
              <CardHeader
                icon={Server}
                title={`Tutte le macchine (${filtered.length})`}
                subtitle="Clicca una riga per aprire i dettagli della macchina"
              />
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
                              <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-muted">
                                {g.type === 'qemu' ? 'VM' : 'CT'}
                              </span>
                              <span className="font-mono text-xs text-muted">{g.vmid}</span>
                              <button
                                type="button"
                                onClick={() => setSelectedGuest(g)}
                                className="font-semibold text-fg hover:text-accent-text"
                              >
                                {g.name}
                              </button>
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
                  </tbody>
                </table>
              </ScrollX>
            </Card>
          )}
        </>
      ) : (
        <Panel>
          <Empty icon={Boxes} title="Nessuna VM o container rilevato">
            Appena un server Proxmox VE invia i suoi dati, qui comparirà la vista visuale di tutte le tue VM e
            container.
          </Empty>
        </Panel>
      )}

      {/* Drawer ispettore visuale quando si clicca una VM o un Container */}
      {selectedGuest && (
        <Drawer
          title={`${selectedGuest.name} (#${selectedGuest.vmid})`}
          subtitle={`${selectedGuest.type === 'qemu' ? 'Macchina Virtuale (VM)' : 'Container LXC (CT)'} · ${selectedGuest.fullServerName} · nodo ${selectedGuest.node}`}
          onClose={() => setSelectedGuest(null)}
          footer={
            <>
              {selectedGuest.guiUrl && (
                <a href={selectedGuest.guiUrl} target="_blank" rel="noreferrer" className="btn-ghost text-xs">
                  <ExternalLink className="h-3.5 w-3.5" /> Apri GUI Proxmox
                </a>
              )}
              <Link to={`/servers/${selectedGuest.serverId}`} className="btn-primary text-xs">
                Vai al server <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </>
          }
        >
          {(() => {
            const g = selectedGuest;
            const isOn = g.status === 'running';
            const cpuPct = isOn && typeof g.cpu === 'number' ? Math.round(g.cpu * 100) : 0;
            const memPct = isOn && g.maxmem ? Math.round((g.mem / g.maxmem) * 100) : 0;
            const bk = backupPillInfo(g.bkState);
            return (
              <div className="space-y-4">
                <div
                  className={`flex items-center justify-between rounded-2xl border p-4 ${
                    isOn ? 'border-ok/40 bg-ok/[0.06]' : 'border-line bg-surface-2/50'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <StatusDot status={isOn ? 'ok' : 'disabled'} size="h-3 w-3" pulse={false} />
                    <div>
                      <div className="text-sm font-bold text-fg">
                        {isOn ? 'Macchina accesa e operativa' : 'Macchina spenta'}
                      </div>
                      {isOn && g.uptime > 0 && (
                        <div className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted">
                          <Clock className="h-3 w-3" /> Attiva da {uptime(g.uptime)}
                        </div>
                      )}
                    </div>
                  </div>
                  <StatusBadge status={isOn ? 'ok' : 'disabled'} label={isOn ? 'RUNNING' : 'STOPPED'} />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col items-center rounded-2xl border border-line bg-surface-2/50 p-4">
                    <RingGauge value={cpuPct} size={56} stroke={4.5} warn={80} crit={95} />
                    <div className="mt-2 text-xs font-semibold text-fg">CPU · {cpuPct}%</div>
                    <div className="font-mono text-[11px] text-muted">{g.maxcpu || '?'} vCPU assegnate</div>
                  </div>
                  <div className="flex flex-col items-center rounded-2xl border border-line bg-surface-2/50 p-4">
                    <RingGauge value={memPct} size={56} stroke={4.5} warn={85} crit={95} />
                    <div className="mt-2 text-xs font-semibold text-fg">RAM · {memPct}%</div>
                    <div className="font-mono text-[11px] text-muted">
                      {isOn ? `${bytes(g.mem)} / ` : ''}
                      {g.maxmem ? bytes(g.maxmem) : '—'}
                    </div>
                  </div>
                </div>

                <dl className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl border border-line bg-surface-2/40 p-3">
                    <dt className="text-[10px] uppercase tracking-wider text-faint">Spazio disco</dt>
                    <dd className="mt-1 font-mono font-bold text-fg">{g.maxdisk ? bytes(g.maxdisk) : '—'}</dd>
                  </div>
                  <div className="rounded-xl border border-line bg-surface-2/40 p-3">
                    <dt className="text-[10px] uppercase tracking-wider text-faint">Protezione Backup</dt>
                    <dd className="mt-1 font-semibold text-fg">{bk ? bk.label : 'Non verificato'}</dd>
                  </div>
                  <div className="rounded-xl border border-line bg-surface-2/40 p-3">
                    <dt className="text-[10px] uppercase tracking-wider text-faint">Sede</dt>
                    <dd className="mt-1 font-semibold text-fg">{g.site || '—'}</dd>
                  </div>
                  <div className="rounded-xl border border-line bg-surface-2/40 p-3">
                    <dt className="text-[10px] uppercase tracking-wider text-faint">Nodo fisico</dt>
                    <dd className="mt-1 font-mono font-semibold text-fg">{g.node}</dd>
                  </div>
                </dl>
              </div>
            );
          })()}
        </Drawer>
      )}
    </div>
  );
}
