import { useState } from 'react';
import {
  Cpu,
  HardDrive,
  Database,
  Archive,
  ListChecks,
  Boxes,
  TriangleAlert,
  Clock,
  PowerOff,
  LayoutGrid,
  Network,
  List,
  CircleCheck,
  ShieldCheck,
  ShieldAlert,
  FileKey2,
  CircuitBoard,
  TrendingUp,
} from 'lucide-react';
import {
  Card,
  CardHeader,
  MetricStrip,
  RingGauge,
  StatusBadge,
  StatusDot,
  ViewSwitch,
  tone,
} from '../../components/ui.jsx';
import { DiskTable, PoolCard, IssueList } from '../../components/health.jsx';
import { DriveBayView } from '../../components/DriveBayView.jsx';
import { StorageRaidTopology } from '../../components/StorageRaidTopology.jsx';
import { ServerHardwareView } from '../../components/ServerHardwareView.jsx';
import { TlsCertCard } from './TlsCertCard.jsx';
import { PbsHealthCard } from './PbsHealthCard.jsx';
import {
  certDaysLeft,
  certStatus,
  diskStatus,
  hwDriveStatus,
  poolStatus,
  storageStatus,
} from '../../../../shared/health.js';
import { bytes, pct, uptime, dateTime } from '../../format.js';

/** LED dei dischi appartenenti a uno specifico nodo del server. */
function nodeDiskLeds(s, nodeName, thresholds) {
  const leds = [];
  const hwSerials = new Set();
  const nodeHw = (s.hwraid || []).find((h) => h.node === nodeName);
  if (nodeHw) {
    for (const d of nodeHw.drives || []) {
      if (d.serial) hwSerials.add(d.serial);
      const st = hwDriveStatus(d, thresholds);
      leds.push({
        key: `hw:${d.controller}:${d.slot}`,
        status: st,
        tip: `Slot ${d.slot} · ${d.model || 'RAID'} · ${d.state || st}`,
      });
    }
  }
  for (const d of (s.disks || []).filter((x) => x.node === nodeName)) {
    if (d.serial && hwSerials.has(d.serial)) continue;
    const st = diskStatus(d, thresholds);
    leds.push({
      key: `pve:${d.devpath}`,
      status: st,
      tip: `${d.devpath.replace(/^\/dev\//, '')} · ${d.model || 'Disco'} · ${d.health || st}`,
    });
  }
  const rank = { critical: 0, warning: 1, pending: 2, ok: 3 };
  return leds.sort((a, b) => (rank[a.status] ?? 2) - (rank[b.status] ?? 2));
}

export function Details({
  s,
  thresholds,
  hwCard,
  backupsCard,
  slaCard = /** @type {import('react').ReactNode} */ (null),
  trendsCard,
  eventsCard = /** @type {import('react').ReactNode} */ (null),
  eventsCount = 0,
  onRefresh,
  refreshing,
}) {
  // Cockpit pulito a 3 schede: evita lo scroll infinito di 10 pannelli impilati
  const [sectionTab, setSectionTab] = useState('overview');
  const [storageView, setStorageView] = useState('bays');
  const [showAllIssues, setShowAllIssues] = useState(false);

  const openStorageTab = (nextView) => {
    setSectionTab('overview');
    setStorageView(nextView);
  };
  const openTlsGuide = () => {
    setSectionTab('storage');
  };

  const hwDrives = (s.hwraid || []).flatMap((h) => h.drives || []);
  const hwSerials = new Set(hwDrives.map((d) => d.serial).filter(Boolean));
  const uniqueDisks = (s.disks || []).filter((d) => !d.serial || !hwSerials.has(d.serial));
  const totalDisks = uniqueDisks.length + hwDrives.length;
  const failed =
    uniqueDisks.filter((d) => diskStatus(d, thresholds) === 'critical').length +
    hwDrives.filter((d) => hwDriveStatus(d, thresholds) === 'critical').length;
  const diskWarn =
    uniqueDisks.filter((d) => diskStatus(d, thresholds) === 'warning').length +
    hwDrives.filter((d) => hwDriveStatus(d, thresholds) === 'warning').length;

  const hwArrays = (s.hwraid || []).reduce((n, h) => n + h.arrays.length, 0);
  const totalRaid = s.pools.length + hwArrays;
  const badPools =
    s.pools.filter((p) => poolStatus(p) !== 'ok').length +
    (s.hwraid || []).reduce((n, h) => n + h.arrays.filter((a) => a.health !== 'ok').length, 0);

  const onlineNodes = s.nodes.filter((n) => n.online).length;
  const issues = s.issues.filter((i) => i.severity !== 'info');
  const infos = s.issues.filter((i) => i.severity === 'info' && i.category === 'collector');

  const nodesPct = s.nodes.length ? Math.round((onlineNodes / s.nodes.length) * 100) : 100;
  const disksPct = totalDisks ? Math.round(((totalDisks - failed) / totalDisks) * 100) : 100;
  const raidPct = totalRaid ? Math.round(((totalRaid - badPools) / totalRaid) * 100) : 100;

  const totalStorUsed = (s.storages || []).reduce((a, x) => a + (x.used || 0), 0);
  const totalStorCap = (s.storages || []).reduce((a, x) => a + (x.total || 0), 0);
  const storPct = totalStorCap ? Math.round((totalStorUsed / totalStorCap) * 100) : 0;

  const certs = s.certs || [];
  const certByNode = new Map(certs.map((c) => [c.node, c]));
  const expiringCerts = certs
    .map((c) => ({ cert: c, status: certStatus(c, thresholds), days: certDaysLeft(c) ?? 0 }))
    .filter((x) => x.status === 'warning' || x.status === 'critical')
    .sort((a, b) => a.days - b.days);
  const hasCertAlert = expiringCerts.length > 0;
  const hasCritCert = expiringCerts.some((x) => x.status === 'critical');

  return (
    <div className="space-y-5">
      {/* Unica barra telemetrica compatta del server */}
      <MetricStrip
        ariaLabel="Salute del server"
        items={[
          {
            icon: Cpu,
            label: 'Nodi online',
            value: `${onlineNodes}/${s.nodes.length}`,
            sub:
              onlineNodes < s.nodes.length
                ? `${s.nodes.length - onlineNodes} offline`
                : s.cluster
                  ? `Cluster ${s.cluster.name}`
                  : 'Operativo',
            ring: nodesPct,
            ringInvert: true,
            status: onlineNodes < s.nodes.length ? 'critical' : 'ok',
          },
          {
            icon: HardDrive,
            label: 'Dischi fisici',
            value: failed ? `${failed} ${failed === 1 ? 'guasto' : 'guasti'}` : `${totalDisks} OK`,
            sub: failed ? `su ${totalDisks} · apri Bay` : diskWarn ? `${diskWarn} avvisi` : 'Tutti sani',
            ring: totalDisks ? disksPct : undefined,
            ringInvert: true,
            status: failed ? 'critical' : diskWarn ? 'warning' : 'ok',
            active: sectionTab === 'overview' && storageView === 'bays',
            onClick: () => openStorageTab('bays'),
          },
          {
            icon: Database,
            label: 'Array RAID',
            value: totalRaid
              ? badPools
                ? `${badPools} problemi`
                : `${totalRaid}/${totalRaid} OK`
              : 'Nessuno',
            sub: totalRaid ? `${s.pools.length} ZFS · ${hwArrays} HW` : 'Nessun RAID',
            ring: totalRaid ? raidPct : undefined,
            ringInvert: true,
            status: badPools ? 'critical' : 'ok',
            active: sectionTab === 'overview' && storageView === 'map',
            onClick: () => openStorageTab('map'),
          },
          s.guests
            ? {
                icon: Boxes,
                label: 'VM / CT attivi',
                value: `${s.guests.vmRunning + s.guests.ctRunning}`,
                sub: `${s.guests.vmRunning}/${s.guests.vmTotal} VM · ${s.guests.ctRunning}/${s.guests.ctTotal} CT`,
                ring:
                  s.guests.vmTotal + s.guests.ctTotal
                    ? Math.round(
                        ((s.guests.vmRunning + s.guests.ctRunning) / (s.guests.vmTotal + s.guests.ctTotal)) *
                          100,
                      )
                    : undefined,
                status: 'ok',
              }
            : {
                icon: Archive,
                label: 'Datastore',
                value: `${s.storages.length}`,
                sub: `${bytes(totalStorUsed)} / ${bytes(totalStorCap)}`,
                ring: totalStorCap ? storPct : undefined,
                status:
                  storPct >= thresholds.storageCrit
                    ? 'critical'
                    : storPct >= thresholds.storageWarn
                      ? 'warning'
                      : 'ok',
              },
        ]}
      />

      {/* Avviso discreto 1 riga se un certificato TLS richiede rinnovo */}
      {hasCertAlert && (
        <div className="card relative flex flex-wrap items-center justify-between gap-3 overflow-hidden px-4 py-2.5 text-xs">
          <span
            aria-hidden="true"
            className={`absolute inset-y-0 left-0 w-1 ${hasCritCert ? 'bg-crit' : 'bg-warn'}`}
          />
          <div className="flex min-w-0 items-center gap-2.5 pl-2">
            <FileKey2 className={`h-4 w-4 shrink-0 ${hasCritCert ? 'text-crit' : 'text-warn'}`} />
            <span className="truncate font-semibold text-fg">
              {expiringCerts.length === 1
                ? `Certificato TLS da rinnovare su ${expiringCerts[0].cert.node} (${
                    expiringCerts[0].days < 0
                      ? 'scaduto'
                      : `scade tra ${expiringCerts[0].days} ${expiringCerts[0].days === 1 ? 'giorno' : 'giorni'}`
                  })`
                : `${expiringCerts.length} certificati TLS da rinnovare su questo server`}
            </span>
          </div>
          <button type="button" onClick={openTlsGuide} className="btn-primary px-3 py-1 text-xs">
            <FileKey2 className="h-3.5 w-3.5" />
            Apri guida rinnovo →
          </button>
        </div>
      )}

      {/* Selettore schede pulito del Cockpit Server (3 viste ordinate al posto di 10 pannelli impilati) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ViewSwitch
          label="Sezioni del server"
          value={sectionTab}
          onChange={setSectionTab}
          options={[
            { id: 'overview', label: 'Nodi & Dischi', icon: Cpu },
            {
              id: 'storage',
              label: hasCertAlert
                ? `Storage, Backup & TLS (${expiringCerts.length})`
                : 'Storage, Backup & TLS',
              icon: Archive,
            },
            {
              id: 'trends',
              label: eventsCount ? `Andamento & Eventi (${eventsCount})` : 'Andamento & Eventi',
              icon: TrendingUp,
            },
          ]}
        />
      </div>

      {sectionTab === 'overview' && (
        <div key="srv-tab-overview" className="pp-enter space-y-5">
          {/* Schede visuali dei Nodi subito in primo piano (anelli CPU/RAM + LED dischi per nodo) */}
          <section aria-labelledby="server-nodes-heading">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-accent-text" />
                <h2 id="server-nodes-heading" className="text-base font-semibold">
                  Nodi {s.cluster ? `· Cluster ${s.cluster.name}` : ''}
                </h2>
              </div>
              <span className="text-xs text-muted">
                {onlineNodes}/{s.nodes.length} online
              </span>
            </div>

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {s.nodes.map((n) => {
                const st = n.online ? 'ok' : 'critical';
                const cpuVal = n.online && n.cpu !== null ? n.cpu * 100 : null;
                const memVal = n.online && n.maxmem ? pct(n.mem, n.maxmem) : null;
                const leds = nodeDiskLeds(s, n.name, thresholds);
                const nodeFailed = leds.filter((l) => l.status === 'critical').length;
                const nodeWarn = leds.filter((l) => l.status === 'warning').length;
                const nodeCert = certByNode.get(n.name);
                const nodeCertSt = nodeCert ? certStatus(nodeCert, thresholds) : null;
                const nodeCertDays = nodeCert ? certDaysLeft(nodeCert) : null;

                return (
                  <div
                    key={n.name}
                    className={`card relative flex flex-col overflow-hidden p-5 ${!n.online ? 'border-crit/40' : ''}`}
                  >
                    <div
                      className={`absolute inset-x-0 top-0 h-1 ${tone(st).bg} ${n.online ? 'opacity-65' : ''}`}
                    />
                    <div className="mb-4 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <StatusDot status={st} size="h-2.5 w-2.5" pulse={!n.online} />
                        <h3 className="truncate font-semibold">{n.name}</h3>
                      </div>
                      <StatusBadge status={st} label={n.online ? 'Online' : 'Offline'} />
                    </div>

                    {n.online ? (
                      <div className="flex flex-1 flex-col gap-3.5">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="flex items-center justify-between rounded-xl border border-line bg-surface-2/60 p-3">
                            <div className="min-w-0">
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                                CPU
                              </div>
                              <div className="mt-0.5 text-base font-semibold tabular-nums">
                                {cpuVal !== null ? `${cpuVal.toFixed(0)}%` : '—'}
                              </div>
                              {n.maxcpu && <div className="text-[11px] text-muted">{n.maxcpu} core</div>}
                            </div>
                            {cpuVal !== null && (
                              <RingGauge
                                value={cpuVal}
                                size={40}
                                stroke={3.5}
                                warn={80}
                                crit={95}
                                showLabel={false}
                              />
                            )}
                          </div>
                          <div className="flex items-center justify-between rounded-xl border border-line bg-surface-2/60 p-3">
                            <div className="min-w-0">
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                                RAM
                              </div>
                              <div className="mt-0.5 text-base font-semibold tabular-nums">
                                {memVal !== null ? `${memVal.toFixed(0)}%` : '—'}
                              </div>
                              {n.maxmem ? (
                                <div className="truncate text-[11px] text-muted">
                                  {bytes(n.mem)} / {bytes(n.maxmem)}
                                </div>
                              ) : null}
                            </div>
                            {memVal !== null && (
                              <RingGauge
                                value={memVal}
                                size={40}
                                stroke={3.5}
                                warn={85}
                                crit={95}
                                showLabel={false}
                              />
                            )}
                          </div>
                        </div>

                        {leds.length > 0 && (
                          <div className="rounded-xl border border-line bg-surface-2/40 p-3">
                            <div className="mb-1.5 flex items-center justify-between text-[11px]">
                              <span className="text-muted">Dischi del nodo</span>
                              <span
                                className={`font-medium ${nodeFailed ? 'text-crit' : nodeWarn ? 'text-warn' : 'text-ok'}`}
                              >
                                {nodeFailed
                                  ? `${nodeFailed} guasti / ${leds.length}`
                                  : nodeWarn
                                    ? `${nodeWarn} avvisi / ${leds.length}`
                                    : `${leds.length} OK`}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1" aria-hidden="true">
                              {leds.slice(0, 16).map((l) => (
                                <span
                                  key={l.key}
                                  title={l.tip}
                                  className={`h-2.5 min-w-[10px] flex-1 rounded-[3px] ${
                                    l.status === 'critical'
                                      ? 'bg-crit shadow-[0_0_8px_rgb(242_84_73/0.8)]'
                                      : l.status === 'warning'
                                        ? 'bg-warn'
                                        : l.status === 'ok'
                                          ? 'bg-ok/80'
                                          : 'bg-surface-3'
                                  }`}
                                />
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                          <span className="inline-flex items-center gap-1.5">
                            <Clock className="h-3.5 w-3.5 text-faint" />
                            <span>Uptime {uptime(n.uptime)}</span>
                          </span>
                          {nodeCert && nodeCertDays !== null && (
                            <button
                              type="button"
                              onClick={openTlsGuide}
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-opacity hover:opacity-85 ${
                                nodeCertSt === 'critical'
                                  ? 'border-crit/40 bg-crit/10 text-crit'
                                  : nodeCertSt === 'warning'
                                    ? 'border-warn/40 bg-warn/10 text-warn'
                                    : 'border-ok/30 bg-ok/10 text-ok'
                              }`}
                              title="Stato certificato TLS e guida al rinnovo"
                            >
                              {nodeCertSt === 'ok' ? (
                                <ShieldCheck className="h-3 w-3" />
                              ) : (
                                <ShieldAlert className="h-3 w-3" />
                              )}
                              <span>{nodeCertDays < 0 ? 'TLS SCADUTO' : `TLS ${nodeCertDays}g`}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-crit/35 bg-crit/[0.04] px-4 py-6 text-center">
                        <PowerOff className="mb-2 h-6 w-6 text-crit" />
                        <div className="text-sm font-medium text-fg">Nodo non raggiungibile</div>
                        <div className="mt-0.5 text-xs text-muted">Spento o disconnesso dal cluster</div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {s.type === 'pbs' && s.pbsHealth && <PbsHealthCard pbsHealth={s.pbsHealth} />}

          {/* Sezione visuale integrata Storage, RAID e Dischi (Bay dischi | Mappa RAID | Dettagli tecnici) */}
          <section aria-labelledby="server-storage-raid-heading" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-pve" />
                <h2 id="server-storage-raid-heading" className="text-base font-semibold">
                  Dischi fisici e RAID
                </h2>
              </div>
              <ViewSwitch
                label="Vista dischi e RAID del server"
                value={storageView}
                onChange={setStorageView}
                options={[
                  { id: 'bays', label: 'Bay dischi', icon: LayoutGrid },
                  { id: 'hw', label: 'Hardware Rack', icon: CircuitBoard },
                  { id: 'map', label: 'Mappa RAID', icon: Network },
                  { id: 'tech', label: 'Dettagli', icon: List },
                ]}
              />
            </div>

            {storageView === 'bays' ? (
              <div key="srv-bays" className="pp-enter">
                <DriveBayView servers={[s]} thresholds={thresholds} showServerLink={false} />
              </div>
            ) : storageView === 'hw' ? (
              <div key="srv-hw" className="pp-enter">
                <ServerHardwareView server={s} thresholds={thresholds} />
              </div>
            ) : storageView === 'map' ? (
              <div key="srv-map" className="pp-enter">
                <StorageRaidTopology
                  servers={[s]}
                  thresholds={thresholds}
                  title={`${s.name} · Topologia Storage, RAID e Dischi`}
                />
              </div>
            ) : (
              <div key="srv-tech" className="pp-enter space-y-6">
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
                      <p className="text-sm text-muted">Nessun pool ZFS rilevato su questo server.</p>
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
                    title="Tabella SMART dischi"
                    subtitle="Valori dettagliati SMART e usura per ogni disco visto da Proxmox"
                  />
                  <DiskTable disks={s.disks} thresholds={thresholds} />
                </Card>
              </div>
            )}
          </section>

          {/* Problemi rilevati (compatti: primi 3 di default con espansione in 1 clic) */}
          <Card>
            <CardHeader
              icon={issues.length ? TriangleAlert : CircleCheck}
              title="Problemi rilevati"
              subtitle={issues.length ? `${issues.length} segnalazioni attive` : 'Nessuna anomalia rilevata'}
              right={
                issues.length > 3 ? (
                  <button
                    type="button"
                    className="btn-ghost py-1 text-xs"
                    onClick={() => setShowAllIssues((v) => !v)}
                  >
                    {showAllIssues ? 'Mostra meno' : `Mostra tutti (${issues.length})`}
                  </button>
                ) : undefined
              }
            />
            <IssueList issues={showAllIssues ? issues : issues.slice(0, 3)} showServer={false} />
            {infos.length > 0 && (
              <div className="border-t border-line px-5 py-3 text-xs text-muted">
                {infos.map((i, k) => (
                  <p key={k}>ℹ️ {i.message}</p>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {sectionTab === 'storage' && (
        <div key="srv-tab-storage" className="pp-enter space-y-5">
          {certs.length > 0 && (
            <TlsCertCard
              certs={certs}
              serverType={s.type}
              serverMode={s.mode}
              serverGuiUrl={s.guiUrl}
              thresholds={thresholds}
              onRefresh={onRefresh}
              refreshing={refreshing}
            />
          )}

          {/* Schede visuali Storage / Datastore con anelli circolari */}
          <Card>
            <CardHeader icon={Archive} title={s.type === 'pbs' ? 'Datastore' : 'Storage'} />
            <div className="grid gap-3.5 p-5 sm:grid-cols-2 lg:grid-cols-3">
              {s.storages.map((x) => {
                const v = pct(x.used, x.total);
                const st = storageStatus(x, thresholds);
                const fc = (s.forecasts || []).find(
                  (f) => f.name === x.name && (!f.node || f.node === x.node),
                );
                const forecastNote =
                  fc && fc.key.startsWith('st|') && fc.daysToFull <= 90
                    ? `Pieno tra ~${fc.daysToFull} giorni`
                    : x.estimatedFull
                      ? `Pieno stimato ${dateTime(x.estimatedFull).split(',')[0]}`
                      : '';
                return (
                  <div
                    key={x.node + x.name}
                    className={`flex items-center gap-4 rounded-2xl border bg-surface-2/50 p-4 ${
                      st === 'critical'
                        ? 'border-crit/40'
                        : st === 'warning'
                          ? 'border-warn/35'
                          : 'border-line'
                    }`}
                  >
                    <RingGauge
                      value={v}
                      size={50}
                      stroke={4}
                      warn={thresholds.storageWarn}
                      crit={thresholds.storageCrit}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <StatusDot status={st} size="h-2 w-2" pulse={false} />
                        <span className="truncate font-semibold">{x.name}</span>
                        <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-muted">
                          {x.type}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-xs text-muted">
                        {bytes(x.used)} / {bytes(x.total)}
                      </div>
                      <div className="mt-1 truncate text-[11px] text-faint">
                        {x.shared ? 'condiviso' : `nodo ${x.node}`}
                        {forecastNote && <span className="text-warn"> · {forecastNote}</span>}
                        {x.error && <span className="text-crit"> · {x.error}</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
              {!s.storages.length && <p className="text-sm text-muted">Nessuno storage rilevato.</p>}
            </div>
          </Card>

          {backupsCard}

          {s.failedTasks.length > 0 && (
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
            </Card>
          )}
        </div>
      )}

      {sectionTab === 'trends' && (
        <div key="srv-tab-trends" className="pp-enter space-y-5">
          {slaCard}
          {trendsCard}
          {eventsCard}
        </div>
      )}
    </div>
  );
}
