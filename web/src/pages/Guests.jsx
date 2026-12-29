import { lazy, Suspense, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Boxes, Cpu, HardDrive, LayoutGrid, List, Network, Power, Search } from 'lucide-react';
import { useData } from '../data.jsx';
import { Loading } from '../useApi.jsx';
import { Empty, MetricStrip, PageHeader, Panel, Segmented, ViewSwitch, useTitle } from '../components/ui.jsx';
import { GuestDrawer, GuestGrid, GuestTable } from './guests/GuestViews.jsx';
import { bytes } from '../format.js';
import { guestBackupState } from '../../../shared/health.js';
import { fullName } from '../../../shared/servers.js';

const GuestTopologyMap = lazy(() =>
  import('../components/GuestTopologyMap.jsx').then((m) => ({ default: m.GuestTopologyMap })),
);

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
              <Suspense
                fallback={
                  <div className="card p-10 text-center text-xs text-muted">
                    Caricamento mappa topologica nodi…
                  </div>
                }
              >
                <GuestTopologyMap nodeGroups={nodeGroups} onSelectGuest={setSelectedGuest} />
              </Suspense>
            </div>
          ) : view === 'grid' ? (
            <GuestGrid nodeGroups={nodeGroups} onSelectGuest={setSelectedGuest} />
          ) : (
            <GuestTable guests={filtered} onSelectGuest={setSelectedGuest} />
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

      {selectedGuest && <GuestDrawer guest={selectedGuest} onClose={() => setSelectedGuest(null)} />}
    </div>
  );
}
