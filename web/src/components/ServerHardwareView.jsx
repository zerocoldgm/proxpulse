import { useMemo, useState } from 'react';
import {
  BatteryCharging,
  BatteryWarning,
  Check,
  CircuitBoard,
  Copy,
  Cpu,
  Database,
  HardDrive,
  MemoryStick,
  Power,
  ShieldAlert,
  ShieldCheck,
  Thermometer,
  Zap,
  Network,
  Clock,
  Tag,
  RotateCw,
} from 'lucide-react';
import { RingGauge, StatusBadge, StatusDot } from './ui.jsx';
import { certDaysLeft, certStatus, diskStatus, hwDriveStatus, poolStatus } from '../../../shared/health.js';
import { bytes, pct, uptime } from '../format.js';

/** Colore barra termica di un disco in base alla temperatura °C. */
function tempTone(temp) {
  if (typeof temp !== 'number' || !Number.isFinite(temp)) return { bar: 'bg-surface-3', text: 'text-muted' };
  if (temp >= 55) return { bar: 'bg-crit', text: 'text-crit' };
  if (temp >= 45) return { bar: 'bg-warn', text: 'text-warn' };
  return { bar: 'bg-info', text: 'text-info' };
}

/** Raccoglie i dischi fisici di un nodo unificando RAID hardware e Proxmox (senza duplicati per seriale). */
function collectNodeDrives(server, nodeName, thresholds) {
  const drives = [];
  const seenSerial = new Set();
  const hw = (server.hwraid || []).find((h) => h.node === nodeName);
  if (hw) {
    for (const d of hw.drives || []) {
      if (d.serial) seenSerial.add(d.serial);
      drives.push({
        id: `hw:${d.controller}:${d.slot}`,
        slot: d.slot || 'BAY',
        model: d.model || 'Disco RAID',
        serial: d.serial || '',
        size: d.size || '',
        temp: typeof d.tempC === 'number' ? d.tempC : null,
        wearout: typeof d.wearout === 'number' ? d.wearout : null,
        kind: d.type || 'RAID',
        status: hwDriveStatus(d, thresholds),
        state: d.state || 'Online',
      });
    }
  }
  for (const d of (server.disks || []).filter((x) => x.node === nodeName)) {
    if (d.serial && seenSerial.has(d.serial)) continue;
    drives.push({
      id: `pve:${d.devpath}`,
      slot: String(d.devpath || '').replace(/^\/dev\//, ''),
      model: [d.vendor, d.model].filter(Boolean).join(' ') || 'Disco',
      serial: d.serial || '',
      size: d.size ? bytes(d.size) : '',
      temp: typeof d.temp === 'number' ? d.temp : null,
      wearout: typeof d.wearout === 'number' ? d.wearout : null,
      kind: (d.type || 'DISK').toUpperCase(),
      status: diskStatus(d, thresholds),
      state: d.health || 'OK',
    });
  }
  return drives;
}

/**
 * Vista Hardware "Rack 2U + Motherboard Live" per il singolo server:
 * frontalino chassis animato con LED e cassetti dischi + schema scheda madre CPU/RAM/PCIe/UPS/TLS.
 *
 * @param {{ server: any, thresholds: any }} props
 */
export function ServerHardwareView({ server, thresholds }) {
  const nodes = useMemo(() => server.nodes || [], [server.nodes]);
  const [activeNodeName, setActiveNodeName] = useState(
    () => nodes.find((n) => n.online)?.name || nodes[0]?.name || '',
  );
  const [selectedDriveId, setSelectedDriveId] = useState(/** @type {string | null} */ (null));
  const [copiedSerial, setCopiedSerial] = useState(false);

  const node = useMemo(
    () => nodes.find((n) => n.name === activeNodeName) || nodes[0] || null,
    [nodes, activeNodeName],
  );

  const drives = useMemo(
    () => (node ? collectNodeDrives(server, node.name, thresholds) : []),
    [server, node, thresholds],
  );

  const selectedDrive = useMemo(
    () =>
      drives.find((d) => d.id === selectedDriveId) ||
      drives.find((d) => d.status === 'critical') ||
      drives.find((d) => d.status === 'warning') ||
      drives[0] ||
      null,
    [drives, selectedDriveId],
  );

  if (!node) {
    return (
      <div className="card p-6 text-sm text-muted">Nessun dato hardware disponibile per questo server.</div>
    );
  }

  const nodePools = (server.pools || []).filter((p) => p.node === node.name);
  const nodeHw = (server.hwraid || []).find((h) => h.node === node.name);
  const nodeCert = (server.certs || []).find((c) => c.node === node.name);
  const nodeUps = (server.ups || []).find((u) => u.node === node.name);
  const nodePassport = (server.passports || []).find((p) => p.node === node.name);
  const nodeNet = (server.network || []).find((x) => x.node === node.name);
  const nodeNtp = (server.ntp || []).find((x) => x.node === node.name);
  const nodeSys = (server.nodeSystems || []).find((x) => x.node === node.name);

  const cpuPct = node.online && typeof node.cpu === 'number' ? Math.min(100, Math.round(node.cpu * 100)) : 0;
  const memPct = node.online && node.maxmem ? Math.min(100, Math.round(pct(node.mem, node.maxmem))) : 0;
  const hasFault =
    !node.online ||
    drives.some((d) => d.status === 'critical') ||
    nodePools.some((p) => poolStatus(p) !== 'ok') ||
    (nodeHw?.arrays || []).some((a) => a.health !== 'ok') ||
    nodeUps?.health === 'critical';

  // Matrice visiva core CPU (max 16 celle per leggibilità)
  const coreCells = Math.max(4, Math.min(16, node.maxcpu || 8));
  const litCores = node.online ? Math.round((cpuPct / 100) * coreCells) : 0;

  // 4 banchi DIMM RAM che si riempiono in base all'uso reale
  const dimmSlots = ['A1', 'A2', 'B1', 'B2'];
  const certSt = nodeCert ? certStatus(nodeCert, thresholds) : null;
  const certDays = nodeCert ? certDaysLeft(nodeCert) : null;

  const copySerial = async (txt) => {
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      setCopiedSerial(true);
      setTimeout(() => setCopiedSerial(false), 1600);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="space-y-5">
      {/* Selettore nodi se il server è un cluster */}
      {nodes.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          {nodes.map((n) => (
            <button
              key={n.name}
              type="button"
              onClick={() => {
                setActiveNodeName(n.name);
                setSelectedDriveId(null);
              }}
              className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                n.name === node.name
                  ? 'border-[#2563eb] bg-[#2563eb] text-white'
                  : 'border-line bg-surface-2 text-muted hover:text-fg'
              }`}
            >
              <StatusDot status={n.online ? 'ok' : 'critical'} size="h-2 w-2" pulse={!n.online} />
              <span>{n.name}</span>
            </button>
          ))}
        </div>
      )}

      {/* 1) FRONTALINO CHASSIS RACK 2U INTERATTIVO */}
      <section
        aria-label={`Chassis Rack 2U ${node.name}`}
        className="card overflow-hidden border-line-strong"
      >
        {/* Cornice metallica superiore del rack */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-2/90 px-4 py-2.5">
          <div className="flex items-center gap-3">
            {/* Orecchia rack sinistra con foro vite */}
            <span
              aria-hidden="true"
              className="hidden h-5 w-5 place-items-center rounded-full border border-line-strong bg-bg sm:grid"
            >
              <span className="h-2 w-2 rounded-full bg-surface-3" />
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold tracking-wider text-fg uppercase">
                {node.name} · 2U CHASSIS
              </span>
              <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-muted">
                {server.version || server.type.toUpperCase()}
              </span>
            </div>
          </div>

          {/* Pannello LED frontale (PWR, ACT, FAULT) */}
          <div className="flex items-center gap-4 text-[10px] font-semibold tracking-wider text-muted uppercase">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  node.online ? 'bg-ok shadow-[0_0_8px_rgb(34_197_94/0.8)]' : 'bg-surface-3'
                }`}
              />
              PWR
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  node.online
                    ? 'bg-accent shadow-[0_0_8px_rgb(59_130_246/0.9)] animate-pulse'
                    : 'bg-surface-3'
                }`}
              />
              NET
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  hasFault ? 'bg-crit shadow-[0_0_10px_rgb(242_84_73/0.95)] animate-pulse' : 'bg-surface-3'
                }`}
              />
              FAULT
            </span>
          </div>
        </div>

        {/* Griglia cassetti dischi hot-swap sul frontalino */}
        <div className="topo-canvas p-4 sm:p-5">
          {drives.length ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
              {drives.map((d, i) => {
                const isSel = selectedDrive?.id === d.id;
                const isCrit = d.status === 'critical';
                const isWarn = d.status === 'warning';
                const tTone = tempTone(d.temp);
                const tempPct =
                  typeof d.temp === 'number'
                    ? Math.max(12, Math.min(100, Math.round(((d.temp - 20) / 50) * 100)))
                    : 0;

                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setSelectedDriveId(d.id)}
                    aria-pressed={isSel}
                    className={`group relative flex flex-col justify-between rounded-xl border p-2.5 text-left transition ${
                      isSel
                        ? 'border-accent bg-surface ring-2 ring-accent/35'
                        : isCrit
                          ? 'border-crit/60 bg-crit/[0.08] hover:border-crit'
                          : isWarn
                            ? 'border-warn/50 bg-warn/[0.06] hover:border-warn'
                            : 'border-line bg-surface/90 hover:border-line-strong'
                    }`}
                  >
                    {/* Maniglia cassetto + numero bay + LED */}
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-[10px] font-bold text-muted">
                        BAY {String(i + 1).padStart(2, '0')}
                      </span>
                      <span className="flex items-center gap-1">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            isCrit
                              ? 'bg-crit shadow-[0_0_8px_rgb(242_84_73/0.95)] animate-pulse'
                              : isWarn
                                ? 'bg-warn'
                                : 'bg-ok/90'
                          }`}
                        />
                        <span className="rounded bg-surface-3 px-1 py-0.2 font-mono text-[9px] text-muted">
                          {d.kind.slice(0, 4)}
                        </span>
                      </span>
                    </div>

                    <div className="my-2">
                      <div className="truncate font-mono text-xs font-semibold text-fg">{d.slot}</div>
                      <div className="truncate text-[10px] text-muted">{d.size || d.model}</div>
                    </div>

                    {/* Micro barra termica o stato usura */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className={`font-mono ${tTone.text}`}>
                          {typeof d.temp === 'number' ? `${d.temp}°C` : d.state}
                        </span>
                        {typeof d.wearout === 'number' && (
                          <span className="font-mono text-muted">{d.wearout}%</span>
                        )}
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
                        <div
                          className={`h-full rounded-full ${
                            isCrit ? 'bg-crit' : isWarn ? 'bg-warn' : tempPct ? tTone.bar : 'bg-ok/75'
                          }`}
                          style={{ width: `${tempPct || (isCrit ? 100 : 45)}%` }}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="py-4 text-center text-xs text-muted">
              Nessun disco fisico segnalato sul nodo {node.name}.
            </p>
          )}

          {/* Barra ispettore del cassetto selezionato */}
          {selectedDrive && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface/95 px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <HardDrive className="h-4 w-4 text-accent-text" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-fg">{selectedDrive.slot}</span>
                    <span className="text-muted">{selectedDrive.model}</span>
                    <StatusBadge status={selectedDrive.status} />
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted">
                    {selectedDrive.size && <span>Capacità: {selectedDrive.size}</span>}
                    {typeof selectedDrive.temp === 'number' && (
                      <span className="inline-flex items-center gap-1">
                        <Thermometer className="h-3 w-3" /> {selectedDrive.temp}°C
                      </span>
                    )}
                    {typeof selectedDrive.wearout === 'number' && (
                      <span>Vita residua SSD: {selectedDrive.wearout}%</span>
                    )}
                    {selectedDrive.serial && <span className="font-mono">S/N: {selectedDrive.serial}</span>}
                  </div>
                </div>
              </div>
              {selectedDrive.serial && (
                <button
                  type="button"
                  onClick={() => copySerial(selectedDrive.serial)}
                  className="btn-ghost px-2.5 py-1.5 text-xs"
                >
                  {copiedSerial ? (
                    <Check className="h-3.5 w-3.5 text-ok" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedSerial ? 'Seriale copiato' : 'Copia seriale'}
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 2) SCHEMA INTERNO MOTHERBOARD & ARCHITETTURA LIVE */}
      <section aria-label={`Architettura interna ${node.name}`} className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-4 py-3">
          <div className="flex items-center gap-2">
            <CircuitBoard className="h-4 w-4 text-accent-text" />
            <h3 className="text-sm font-semibold">Mappa Hardware Interna · {node.name}</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {nodeSys?.rebootRequired && (
              <span className="inline-flex items-center gap-1 rounded-full border border-warn/45 bg-warn/15 px-2 py-0.5 text-[11px] font-semibold text-warn">
                <RotateCw className="h-3 w-3" /> Riavvio kernel richiesto
              </span>
            )}
            <span className="font-mono text-xs text-muted">
              {node.online ? `Uptime ${uptime(node.uptime)}` : 'Nodo offline'}
            </span>
          </div>
        </div>

        {/* Passaporto Hardware Chassis (DMI: Marca, Modello, Service Tag, BIOS, Kernel) */}
        {(nodePassport || nodeSys?.kernel) && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-2/50 px-5 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <span className="inline-flex items-center gap-1.5 font-semibold text-fg">
                <Tag className="h-3.5 w-3.5 text-accent-text" />
                {[nodePassport?.vendor, nodePassport?.model].filter(Boolean).join(' · ') ||
                  'Passaporto Hardware'}
              </span>
              {nodePassport?.serial && (
                <span className="font-mono text-muted">
                  Service Tag: <strong className="text-fg">{nodePassport.serial}</strong>
                </span>
              )}
              {nodePassport?.bios && <span className="font-mono text-muted">BIOS {nodePassport.bios}</span>}
              {nodeSys?.kernel && <span className="font-mono text-muted">Kernel {nodeSys.kernel}</span>}
            </div>
            {nodePassport?.serial && (
              <button
                type="button"
                onClick={() => copySerial(nodePassport.serial)}
                className="btn-ghost px-2.5 py-1 text-[11px]"
              >
                {copiedSerial ? <Check className="h-3 w-3 text-ok" /> : <Copy className="h-3 w-3" />}
                Copia Service Tag
              </button>
            )}
          </div>
        )}

        <div className="topo-canvas grid gap-4 p-4 sm:p-5 lg:grid-cols-2">
          {/* Blocco CPU Socket + matrice core animata */}
          <div className="rounded-2xl border border-line bg-surface/95 p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="grid h-9 w-9 place-items-center rounded-xl border border-accent/35 bg-accent/15 text-accent-text">
                  <Cpu className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[10px] font-bold tracking-wider text-faint uppercase">CPU Socket</div>
                  <div className="text-sm font-bold text-fg">
                    {node.maxcpu ? `${node.maxcpu} Core / Thread` : 'Processore'}
                  </div>
                </div>
              </div>
              <RingGauge value={cpuPct} size={46} stroke={4} warn={80} crit={95} />
            </div>

            <div className="mt-4 rounded-xl border border-line bg-bg/70 p-3">
              <div className="mb-2 flex items-center justify-between text-[10px] text-muted">
                <span>Matrice carico core in tempo reale</span>
                <span className="font-mono font-semibold text-fg">{cpuPct}%</span>
              </div>
              <div className="grid grid-cols-8 gap-1.5" aria-hidden="true">
                {Array.from({ length: coreCells }, (_, idx) => {
                  const active = idx < litCores;
                  const tone =
                    cpuPct >= 90
                      ? 'bg-crit shadow-[0_0_8px_rgb(242_84_73/0.7)]'
                      : cpuPct >= 75
                        ? 'bg-warn'
                        : 'bg-accent shadow-[0_0_8px_rgb(59_130_246/0.6)]';
                  return (
                    <div
                      key={idx}
                      className={`flex h-6 items-center justify-center rounded-md border font-mono text-[9px] transition-colors ${
                        active
                          ? `${tone} border-transparent font-bold text-white`
                          : 'border-line bg-surface-2 text-faint'
                      }`}
                    >
                      C{idx}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Blocco Banchi Memoria DIMM (A1, A2, B1, B2) */}
          <div className="rounded-2xl border border-line bg-surface/95 p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="grid h-9 w-9 place-items-center rounded-xl border border-info/35 bg-info/15 text-info">
                  <MemoryStick className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[10px] font-bold tracking-wider text-faint uppercase">
                    Memory Banks · DIMM
                  </div>
                  <div className="text-sm font-bold text-fg">
                    {node.maxmem ? `${bytes(node.mem)} / ${bytes(node.maxmem)}` : 'RAM'}
                  </div>
                </div>
              </div>
              <RingGauge value={memPct} size={46} stroke={4} warn={85} crit={95} />
            </div>

            <div className="mt-4 grid grid-cols-4 gap-2.5 rounded-xl border border-line bg-bg/70 p-3">
              {dimmSlots.map((slot, i) => {
                // Riempimento realistico distribuito sui 4 banchi
                const bankFill = Math.max(0, Math.min(100, Math.round(memPct + (i % 2 === 0 ? 4 : -4))));
                const fillCls =
                  memPct >= 95
                    ? 'bg-crit'
                    : memPct >= 85
                      ? 'bg-warn'
                      : 'bg-gradient-to-t from-[#2563eb] to-[#38bdf8]';
                return (
                  <div key={slot} className="flex flex-col items-center gap-1.5">
                    <div className="relative flex h-16 w-full items-end overflow-hidden rounded-lg border border-line-strong bg-surface-2 p-1">
                      <div
                        className={`w-full rounded ${fillCls} transition-all duration-300`}
                        style={{ height: `${node.online ? Math.max(6, bankFill) : 0}%` }}
                      />
                    </div>
                    <span className="font-mono text-[10px] font-semibold text-muted">{slot}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Blocco Bus PCIe / Controller RAID / Pool ZFS */}
          <div className="rounded-2xl border border-line bg-surface/95 p-4">
            <div className="mb-3 flex items-center gap-2.5">
              <span className="grid h-9 w-9 place-items-center rounded-xl border border-pve/35 bg-pve/15 text-pve">
                <Database className="h-4 w-4" />
              </span>
              <div>
                <div className="text-[10px] font-bold tracking-wider text-faint uppercase">
                  PCIe & Storage Controller
                </div>
                <div className="text-sm font-bold text-fg">
                  {nodePools.length} ZFS · {nodeHw?.controllers?.length || 0} RAID Controller
                </div>
              </div>
            </div>

            <div className="space-y-2">
              {(nodeHw?.controllers || []).map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/60 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-fg">{c.model}</div>
                    <div className="text-[11px] text-muted">
                      {c.vendor}
                      {c.battery ? ` · BBU ${c.battery.state}` : ''}
                    </div>
                  </div>
                  <StatusBadge status={c.health} label={c.state || 'OK'} />
                </div>
              ))}
              {nodePools.map((p) => (
                <div
                  key={p.name}
                  className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/60 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-fg">Pool ZFS · {p.name}</div>
                    <div className="font-mono text-[11px] text-muted">
                      {bytes(p.alloc)} / {bytes(p.size)}
                    </div>
                  </div>
                  <StatusBadge status={poolStatus(p)} label={p.health} />
                </div>
              ))}
              {!nodePools.length && !nodeHw?.controllers?.length && (
                <p className="rounded-xl border border-dashed border-line px-3 py-3 text-xs text-muted">
                  Nessun controller RAID o pool ZFS rilevato su questo nodo.
                </p>
              )}
            </div>
          </div>

          {/* Blocco Alimentazione UPS (NUT/APC) + Scudo Certificato TLS */}
          <div className="rounded-2xl border border-line bg-surface/95 p-4">
            <div className="mb-3 flex items-center gap-2.5">
              <span className="grid h-9 w-9 place-items-center rounded-xl border border-ok/35 bg-ok/15 text-ok">
                <Power className="h-4 w-4" />
              </span>
              <div>
                <div className="text-[10px] font-bold tracking-wider text-faint uppercase">
                  Alimentazione UPS & Sicurezza TLS
                </div>
                <div className="text-sm font-bold text-fg">Stato continuità elettrica e HTTPS</div>
              </div>
            </div>

            <div className="space-y-2.5">
              {/* Stato UPS */}
              {nodeUps ? (
                <div
                  className={`rounded-xl border p-3 text-xs ${
                    nodeUps.health === 'critical'
                      ? 'border-crit/45 bg-crit/[0.07]'
                      : nodeUps.health === 'warning'
                        ? 'border-warn/45 bg-warn/[0.06]'
                        : 'border-line bg-surface-2/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-fg">
                      {nodeUps.onBattery ? (
                        <BatteryWarning className="h-4 w-4 text-crit" />
                      ) : (
                        <BatteryCharging className="h-4 w-4 text-ok" />
                      )}
                      {nodeUps.model || 'UPS Locale'}
                    </span>
                    <StatusBadge
                      status={nodeUps.health}
                      label={nodeUps.onBattery ? 'SU BATTERIA' : 'Rete OK'}
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-muted">
                    {typeof nodeUps.chargePct === 'number' && <span>Batteria: {nodeUps.chargePct}%</span>}
                    {typeof nodeUps.loadPct === 'number' && <span>Carico: {nodeUps.loadPct}%</span>}
                    {typeof nodeUps.runtimeMin === 'number' && (
                      <span>Autonomia: ~{nodeUps.runtimeMin} min</span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border border-dashed border-line bg-surface-2/30 px-3 py-2.5 text-xs text-muted">
                  <Zap className="h-3.5 w-3.5 text-faint" />
                  <span>Nessun UPS (NUT / apcupsd) collegato a questo nodo.</span>
                </div>
              )}

              {/* Stato Certificato TLS */}
              {nodeCert && certDays !== null ? (
                <a
                  href="#server-tls-certs"
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs transition hover:opacity-90 ${
                    certSt === 'critical'
                      ? 'border-crit/45 bg-crit/[0.06]'
                      : certSt === 'warning'
                        ? 'border-warn/45 bg-warn/[0.06]'
                        : 'border-line bg-surface-2/60'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 font-semibold text-fg">
                    {certSt === 'ok' ? (
                      <ShieldCheck className="h-4 w-4 text-ok" />
                    ) : (
                      <ShieldAlert
                        className={`h-4 w-4 ${certSt === 'critical' ? 'text-crit' : 'text-warn'}`}
                      />
                    )}
                    Certificato TLS ({nodeCert.filename})
                  </span>
                  <StatusBadge
                    status={certSt || 'ok'}
                    label={certDays < 0 ? 'SCADUTO' : `${certDays}g residui`}
                  />
                </a>
              ) : (
                <div className="rounded-xl border border-dashed border-line bg-surface-2/30 px-3 py-2.5 text-xs text-muted">
                  Certificato TLS in attesa di lettura (Agent v13+).
                </div>
              )}
            </div>
          </div>

          {/* Blocco Rete Fisica, Bond/LACP e Orologio NTP */}
          {(nodeNet || nodeNtp) && (
            <div className="rounded-2xl border border-line bg-surface/95 p-4 lg:col-span-2">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="grid h-9 w-9 place-items-center rounded-xl border border-accent/35 bg-accent/15 text-accent-text">
                    <Network className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-[10px] font-bold tracking-wider text-faint uppercase">
                      Rete Fisica, Bond/LACP & Orologio NTP
                    </div>
                    <div className="text-sm font-bold text-fg">
                      {nodeNet?.nics?.length || 0} schede fisiche · {nodeNet?.bonds?.length || 0} bond
                    </div>
                  </div>
                </div>
                {nodeNtp && (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                      nodeNtp.synced ? 'border-ok/35 bg-ok/10 text-ok' : 'border-warn/45 bg-warn/15 text-warn'
                    }`}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    {nodeNtp.synced
                      ? `NTP sincronizzato (${nodeNtp.source}${nodeNtp.offsetMs !== null ? ` · ${nodeNtp.offsetMs} ms` : ''})`
                      : `NTP NON sincronizzato (${nodeNtp.source})`}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {(nodeNet?.bonds || []).map((b) => {
                  const degraded = b.up < b.total;
                  return (
                    <div
                      key={`bond:${b.name}`}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                        b.up === 0
                          ? 'border-crit/45 bg-crit/10'
                          : degraded
                            ? 'border-warn/45 bg-warn/10'
                            : 'border-ok/35 bg-ok/[0.06]'
                      }`}
                    >
                      <StatusDot
                        status={b.up === 0 ? 'critical' : degraded ? 'warning' : 'ok'}
                        size="h-2 w-2"
                        pulse={degraded}
                      />
                      <span className="font-mono font-bold text-fg">{b.name}</span>
                      <span className="text-muted">
                        ({b.up}/{b.total} link
                        {b.downSlaves?.length ? ` · giù: ${b.downSlaves.join(', ')}` : ''})
                      </span>
                    </div>
                  );
                })}
                {(nodeNet?.nics || []).map((nic) => {
                  const isUp = nic.state === 'up';
                  const slow = isUp && nic.speedMbps === 100;
                  const speedTxt = nic.speedMbps
                    ? nic.speedMbps >= 1000
                      ? `${nic.speedMbps / 1000} Gbps`
                      : `${nic.speedMbps} Mbps`
                    : '';
                  return (
                    <div
                      key={`nic:${nic.name}`}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                        slow
                          ? 'border-warn/45 bg-warn/10'
                          : isUp
                            ? 'border-line bg-surface-2/60'
                            : 'border-line/70 bg-surface-2/30 opacity-75'
                      }`}
                    >
                      <StatusDot
                        status={slow ? 'warning' : isUp ? 'ok' : 'disabled'}
                        size="h-2 w-2"
                        pulse={false}
                      />
                      <span className="font-mono font-semibold text-fg">{nic.name}</span>
                      <span
                        className={`font-mono text-[11px] ${slow ? 'font-bold text-warn' : 'text-muted'}`}
                      >
                        {isUp ? speedTxt || 'UP' : nic.state.toUpperCase()}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
