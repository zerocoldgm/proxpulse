import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronRight,
  Cpu,
  Database,
  HardDrive,
  LayoutGrid,
  MapPin,
  Network,
  Plus,
  Server,
  Terminal,
  Wrench,
} from 'lucide-react';
import { api, errorText } from '../api.js';
import { useData } from '../data.jsx';
import { Loading } from '../useApi.jsx';
import { Empty, MetricStrip, Panel, StatusBadge, ViewSwitch, useTitle } from '../components/ui.jsx';
import { InfraTopology } from '../components/InfraTopology.jsx';
import { DriveBayView } from '../components/DriveBayView.jsx';
import { StorageRaidTopology } from '../components/StorageRaidTopology.jsx';
import QuickAddModal from '../components/QuickAddModal.jsx';
import { ServerCard, plural } from './dashboard/ServerCard.jsx';
import { groupBySite } from '../sites.js';
import { until } from '../format.js';
import { diskStatus, hwDriveStatus, poolStatus } from '../../../shared/health.js';

const SITE_MAINT_OPTIONS = [
  [60, '1 ora'],
  [120, '2 ore'],
  [240, '4 ore'],
  [480, '8 ore'],
];

/** Pulsante rapido "Manutenzione sede": silenzia tutti i server della sede in 1 click. */
function SiteMaintenanceButton({ siteName, active, onChange }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const box = useRef(/** @type {HTMLDivElement | null} */ (null));

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    const onDown = (e) => !box.current?.contains(e.target) && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  const run = async (fn) => {
    setBusy(true);
    setErr('');
    try {
      await fn();
      setOpen(false);
      await onChange();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (active) {
    return (
      <button
        type="button"
        className="btn-ghost py-1.5 text-xs"
        disabled={busy}
        onClick={() => run(() => api.del(`/sites/maintenance?site=${encodeURIComponent(siteName)}`))}
      >
        <Wrench className="h-3.5 w-3.5 text-info" /> Termina manutenzione
      </button>
    );
  }

  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        className="btn-ghost py-1.5 text-xs"
        disabled={busy}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <Wrench className="h-3.5 w-3.5" /> Silenzia sede
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-2 w-60 rounded-xl border border-line bg-surface p-2 shadow-xl">
          <p className="px-2 pb-2 pt-1 text-xs text-muted">
            Mette in pausa le notifiche di tutti i server di {siteName} mentre lavori.
          </p>
          {SITE_MAINT_OPTIONS.map(([minutes, label]) => (
            <button
              key={minutes}
              type="button"
              className="block w-full rounded-lg px-3 py-1.5 text-left text-sm hover:bg-surface-2"
              onClick={() => run(() => api.post('/sites/maintenance', { site: siteName, minutes }))}
            >
              {label}
            </button>
          ))}
          {err && (
            <p role="alert" className="px-2 pt-1 text-xs text-crit">
              {err}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Cockpit visuale dedicato a una singola Sede (/sites/:site):
 * mappa della sede, bay dischi frontali, topologia RAID e schede server con LED live.
 */
export default function SiteDetail() {
  const { site: rawSite } = useParams();
  const siteName = decodeURIComponent(rawSite || '');
  const { overview, error, refresh } = useData();
  const [view, setView] = useState('map');
  const [addMode, setAddMode] = useState(/** @type {'site' | 'server' | null} */ (null));

  useTitle(siteName ? `Sede ${siteName}` : 'Sede');

  const group = useMemo(() => {
    if (!overview) return null;
    const groups = groupBySite(overview.servers);
    return groups.find((g) => g.name.toLowerCase() === siteName.toLowerCase()) || null;
  }, [overview, siteName]);

  if (!overview) return <Loading error={error} />;

  if (!group) {
    return (
      <Panel className="mx-auto mt-10 max-w-lg p-6 text-center">
        <Empty icon={MapPin} title={`Sede “${siteName}” non trovata`}>
          La sede non esiste o non ha ancora server collegati.
          <div className="mt-5 flex justify-center gap-2">
            <Link to="/" className="btn-ghost">
              <ArrowLeft className="h-4 w-4" /> Torna alla panoramica
            </Link>
            <button type="button" className="btn-primary" onClick={() => setAddMode('site')}>
              <MapPin className="h-4 w-4" /> Collega sede
            </button>
          </div>
        </Empty>
        {addMode && (
          <QuickAddModal initialMode={addMode} initialSite={siteName} onClose={() => setAddMode(null)} />
        )}
      </Panel>
    );
  }

  const servers = group.servers;
  const thresholds = overview.thresholds;
  const maintServers = servers.filter((s) => Boolean(s.maintenanceUntil));
  const siteInMaintenance = servers.length > 0 && maintServers.length === servers.length;
  const maintUntil = maintServers[0]?.maintenanceUntil || null;

  const onlineServers = servers.filter((s) => s.reachable).length;
  const offlineServers = servers.filter((s) => s.status === 'offline').length;
  const awaitingServers = servers.filter((s) => !s.reachable && s.awaitingAgent).length;
  const allNodes = servers.flatMap((s) => s.nodes || []);
  const onlineNodes = allNodes.filter((n) => n.online).length;

  const allDisks = servers.flatMap((s) => s.disks || []);
  const allHwDrives = servers.flatMap((s) => (s.hwraid || []).flatMap((h) => h.drives || []));
  const hwSerials = new Set(allHwDrives.map((d) => d.serial).filter(Boolean));
  const uniqueDisks = allDisks.filter((d) => !d.serial || !hwSerials.has(d.serial));
  const totalDisks = uniqueDisks.length + allHwDrives.length;
  const failedDisks =
    uniqueDisks.filter((d) => diskStatus(d, thresholds) === 'critical').length +
    allHwDrives.filter((d) => hwDriveStatus(d, thresholds) === 'critical').length;
  const warnDisks =
    uniqueDisks.filter((d) => diskStatus(d, thresholds) === 'warning').length +
    allHwDrives.filter((d) => hwDriveStatus(d, thresholds) === 'warning').length;

  const allPools = servers.flatMap((s) => s.pools || []);
  const allHwArrays = servers.flatMap((s) => (s.hwraid || []).flatMap((h) => h.arrays || []));
  const totalRaid = allPools.length + allHwArrays.length;
  const badRaid =
    allPools.filter((p) => poolStatus(p) !== 'ok').length +
    allHwArrays.filter((a) => a.health !== 'ok').length;

  const scopedOverview = {
    ...overview,
    servers,
    summary: {
      ...overview.summary,
      servers: {
        ...overview.summary.servers,
        total: servers.length,
        online: onlineServers,
        offline: offlineServers,
      },
      disks: {
        ...overview.summary.disks,
        total: totalDisks,
        failed: failedDisks,
      },
    },
  };

  return (
    <>
      {/* Intestazione sede */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <span
            className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#3b82f6] to-[#1d4ed8] text-white shadow-[0_8px_20px_-6px_rgb(37_99_235/0.6)]"
            aria-hidden="true"
          >
            <MapPin className="h-6 w-6" />
          </span>
          <div>
            <nav aria-label="Percorso" className="mb-1 flex items-center gap-1 text-xs text-muted">
              <Link to="/" className="transition hover:text-accent-text">
                Panoramica
              </Link>
              <ChevronRight className="h-3 w-3 text-faint" aria-hidden="true" />
              <span className="font-medium text-fg">{group.name}</span>
            </nav>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight">{group.name}</h1>
              <StatusBadge status={group.status} />
            </div>
            <p className="mt-0.5 text-sm text-muted">
              {servers.length} server · {allNodes.length} nodi · {totalDisks} dischi fisici
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!group.unassigned && (
            <SiteMaintenanceButton siteName={group.name} active={siteInMaintenance} onChange={refresh} />
          )}
          {!group.unassigned && (
            <button type="button" className="btn-primary py-1.5 text-xs" onClick={() => setAddMode('site')}>
              <Terminal className="h-3.5 w-3.5" /> Comando sede
            </button>
          )}
          <button type="button" className="btn-ghost py-1.5 text-xs" onClick={() => setAddMode('server')}>
            <Plus className="h-3.5 w-3.5" /> Server
          </button>
        </div>
      </div>

      {maintServers.length > 0 && (
        <div className="mb-5 flex items-center gap-3 rounded-xl border border-info/35 bg-info/10 px-4 py-3 text-xs text-info">
          <Wrench className="h-4 w-4 shrink-0" />
          <span>
            {siteInMaintenance
              ? `Tutta la sede è in manutenzione fino alle ${until(maintUntil)}: le notifiche sono in pausa.`
              : `${maintServers.length} server su ${servers.length} in manutenzione (notifiche in pausa).`}
          </span>
        </div>
      )}

      {/* Unica striscia telemetrica compatta della sede */}
      <MetricStrip
        className="mb-4"
        ariaLabel={`Indicatori sede ${group.name}`}
        items={[
          {
            icon: Server,
            label: 'Server online',
            value: `${onlineServers}/${servers.length}`,
            sub: offlineServers
              ? `${offlineServers} offline`
              : awaitingServers
                ? `${awaitingServers} in attesa agent`
                : onlineServers < servers.length
                  ? `${servers.length - onlineServers} non attivi`
                  : 'Tutti raggiungibili',
            ring: servers.length ? Math.round((onlineServers / servers.length) * 100) : 100,
            ringInvert: true,
            status: offlineServers ? 'critical' : awaitingServers ? 'warning' : 'ok',
          },
          {
            icon: Cpu,
            label: 'Nodi attivi',
            value: `${onlineNodes}/${allNodes.length}`,
            sub:
              allNodes.length - onlineNodes
                ? plural(allNodes.length - onlineNodes, 'nodo offline', 'nodi offline')
                : 'Tutti operativi',
            ring: allNodes.length ? Math.round((onlineNodes / allNodes.length) * 100) : 100,
            ringInvert: true,
            status: onlineNodes < allNodes.length ? 'critical' : 'ok',
          },
          {
            icon: HardDrive,
            label: 'Dischi fisici',
            value: failedDisks ? plural(failedDisks, 'guasto', 'guasti') : `${totalDisks} OK`,
            sub: failedDisks
              ? `su ${totalDisks} · apri Bay`
              : warnDisks
                ? plural(warnDisks, 'avviso', 'avvisi')
                : 'Apri Bay dischi',
            ring: totalDisks ? Math.round(((totalDisks - failedDisks) / totalDisks) * 100) : 100,
            ringInvert: true,
            status: failedDisks ? 'critical' : warnDisks ? 'warning' : 'ok',
            active: view === 'bays',
            onClick: () => setView('bays'),
          },
          {
            icon: Database,
            label: 'Array RAID',
            value: badRaid ? `${badRaid} problemi` : totalRaid ? `${totalRaid}/${totalRaid} OK` : 'Nessuno',
            sub: totalRaid ? `${allPools.length} ZFS · ${allHwArrays.length} HW` : 'Nessun RAID',
            ring: totalRaid ? Math.round(((totalRaid - badRaid) / totalRaid) * 100) : undefined,
            ringInvert: true,
            status: badRaid ? 'critical' : 'ok',
            active: view === 'raid',
            onClick: () => setView('raid'),
          },
        ]}
      />

      {/* Selettore vista visuale della sede */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <ViewSwitch
          label="Vista della sede"
          value={view}
          onChange={setView}
          options={[
            { id: 'map', label: 'Mappa sede', icon: Network },
            { id: 'bays', label: 'Bay dischi', icon: LayoutGrid },
            { id: 'raid', label: 'Mappa RAID', icon: Database },
          ]}
        />
      </div>

      {view === 'bays' ? (
        <div key="site-bays" className="pp-enter">
          <DriveBayView servers={servers} thresholds={thresholds} />
        </div>
      ) : view === 'raid' ? (
        <div key="site-raid" className="pp-enter">
          <StorageRaidTopology
            servers={servers}
            thresholds={thresholds}
            title={`${group.name} · Topologia Storage, RAID e Dischi`}
          />
        </div>
      ) : (
        <div key="site-map" className="pp-enter space-y-6">
          <InfraTopology overview={scopedOverview} />

          <section aria-labelledby="site-servers-heading">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="site-servers-heading" className="text-base font-semibold">
                Server nella sede {group.name}
              </h2>
              <span className="text-xs text-muted">Clicca un server per la vista dettagliata</span>
            </div>
            <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {servers.map((s) => (
                <ServerCard key={s.id} s={s} thresholds={thresholds} headingLevel="h3" />
              ))}
            </div>
          </section>
        </div>
      )}

      {addMode && (
        <QuickAddModal
          initialMode={addMode}
          initialSite={group.unassigned ? '' : group.name}
          onClose={() => setAddMode(null)}
        />
      )}
    </>
  );
}
