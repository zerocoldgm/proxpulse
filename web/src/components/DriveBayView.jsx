import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CircuitBoard,
  ClipboardList,
  Copy,
  HardDrive,
  Server,
  ShieldAlert,
  ShieldCheck,
  Thermometer,
} from 'lucide-react';
import { Bar, RingGauge, StatusBadge, StatusDot } from './ui.jsx';
import { diskStatus, hwDriveStatus } from '../../../shared/health.js';
import { bytes } from '../format.js';
import { fullName } from '../../../shared/servers.js';

/**
 * @typedef {object} BayItem
 * @property {string} id
 * @property {string} serverId
 * @property {string} serverName
 * @property {string} node
 * @property {string} slot
 * @property {string} source        'hwraid' | 'proxmox'
 * @property {string} controller
 * @property {string} model
 * @property {string} serial
 * @property {string} type
 * @property {string} size
 * @property {string} array
 * @property {string} stateLabel
 * @property {'ok' | 'warning' | 'critical' | 'pending'} status
 * @property {number | null} tempC
 * @property {number | null} wearout
 * @property {string} notes
 * @property {{ level: 'ok' | 'watch' | 'soon' | 'urgent', label: string, reason: string, deltaBad?: number, badCount?: number, maxTemp?: number | null } | null} radar
 */

const RADAR_STYLE = {
  urgent: { box: 'border-crit/45 bg-crit/10 text-crit', badge: 'critical' },
  soon: { box: 'border-warn/45 bg-warn/10 text-warn', badge: 'warning' },
  watch: { box: 'border-warn/35 bg-warn/10 text-warn', badge: 'warning' },
  ok: { box: 'border-ok/35 bg-ok/10 text-ok', badge: 'ok' },
};

/** Genera la scheda pronta da incollare su WhatsApp/email per il tecnico in sede o il fornitore. */
function buildReplacementSheet(d) {
  const lines = [
    'SCHEDA SOSTITUZIONE DISCO — ProxPulse',
    `• Sede / Server: ${d.serverName}`,
    `• Nodo: ${d.node}`,
    `• Posizione / Bay: ${d.slot} (${d.source === 'hwraid' ? `Controller ${d.controller}` : d.controller})`,
    `• Modello: ${d.model}`,
    `• Seriale (S/N): ${d.serial || 'non rilevato'}`,
    `• Capacità / Tipo: ${d.size} · ${d.type}`,
    `• Array / Utilizzo: ${d.array}`,
    `• Stato: ${d.radar?.label || d.stateLabel}${typeof d.tempC === 'number' ? ` · ${d.tempC}°C` : ''}${typeof d.wearout === 'number' ? ` · Vita SSD ${d.wearout}%` : ''}`,
  ];
  if (d.radar?.reason) lines.push(`• Motivo: ${d.radar.reason}`);
  if (d.notes) lines.push(`• Note SMART/RAID: ${d.notes}`);
  return lines.join('\n');
}

function smartNotesOf(d) {
  const out = [];
  if (d.reallocated > 0) out.push(`${d.reallocated} settori riallocati`);
  if (d.pending > 0) out.push(`${d.pending} settori pendenti`);
  if (d.uncorrectable > 0) out.push(`${d.uncorrectable} settori non correggibili`);
  if (d.mediaErrors > 0) out.push(`${d.mediaErrors} errori media NVMe`);
  return out.join(', ');
}

/**
 * Mappa fisica dei bay dischi per nodo (ispirata alla vista fisica Motherboard di AtlasPVE)
 * con pannello laterale "Disco selezionato" e copia rapida del seriale.
 *
 * @param {{ servers: any[], thresholds: any, showServerLink?: boolean }} props
 */
export function DriveBayView({ servers, thresholds, showServerLink = true }) {
  const [selectedId, setSelectedId] = useState(/** @type {string | null} */ (null));
  const [copied, setCopied] = useState(false);
  const [sheetCopied, setSheetCopied] = useState(false);

  const { chassisList, byId, firstIssueId, arrayRisks } = useMemo(() => {
    /** @type {{ key: string, serverId: string, serverName: string, node: string, controllers: string[], bays: BayItem[] }[]} */
    const list = [];
    /** @type {Map<string, BayItem>} */
    const map = new Map();
    /** @type {string | null} */
    let issueId = null;
    /** @type {any[]} */
    const risks = [];

    for (const s of servers) {
      const sName = fullName(s);
      const radarMap = s.diskRadar?.byKey || {};
      for (const r of s.diskRadar?.arrayRisks || []) {
        risks.push({ ...r, serverId: s.id, serverName: sName });
      }
      const nodeNames = new Set([
        ...(s.nodes || []).map((n) => n.name),
        ...(s.disks || []).map((d) => d.node),
        ...(s.hwraid || []).map((h) => h.node),
      ]);

      for (const node of [...nodeNames].sort()) {
        /** @type {BayItem[]} */
        const bays = [];
        const controllers = [];
        const nodeHw = (s.hwraid || []).find((h) => h.node === node);
        const hwSerials = new Set();

        if (nodeHw) {
          for (const c of nodeHw.controllers || []) controllers.push(c.model || c.vendor);
          for (const d of nodeHw.drives || []) {
            if (d.serial) hwSerials.add(d.serial);
            const st = hwDriveStatus(d, thresholds);
            const eff = st === 'critical' || st === 'warning' || st === 'ok' ? st : 'pending';
            const id = `hw:${s.id}:${node}:${d.controller}:${d.slot}`;
            const radar = radarMap[`hw:${node}:${d.controller}:${d.slot}`] || null;
            /** @type {BayItem} */
            const item = {
              id,
              serverId: s.id,
              serverName: sName,
              node,
              slot: d.controller === 'md' ? d.slot : `Slot ${d.slot}`,
              source: 'hwraid',
              controller: d.controller === 'md' ? 'mdadm' : d.controller,
              model: d.model || 'Disco RAID',
              serial: d.serial || '',
              type: d.type || 'RAID',
              size: d.size || '—',
              array: d.array || 'Non assegnato',
              stateLabel: d.state || 'OK',
              status: eff,
              tempC: typeof d.tempC === 'number' ? d.tempC : null,
              wearout: typeof d.wearout === 'number' ? d.wearout : null,
              notes: d.notes || '',
              radar,
            };
            bays.push(item);
            map.set(id, item);
            if (!issueId && (eff === 'critical' || eff === 'warning' || (radar && radar.level !== 'ok')))
              issueId = id;
          }
        }

        for (const d of (s.disks || []).filter((x) => x.node === node)) {
          // evita duplicati visivi se il disco fisico è già rappresentato nella riga mdadm sullo stesso nodo
          if (d.serial && hwSerials.has(d.serial)) continue;
          const st = diskStatus(d, thresholds);
          const eff = st === 'critical' || st === 'warning' || st === 'ok' ? st : 'pending';
          const id = `pve:${s.id}:${node}:${d.devpath}`;
          const radar = radarMap[`pve:${node}:${d.devpath}`] || null;
          /** @type {BayItem} */
          const item = {
            id,
            serverId: s.id,
            serverName: sName,
            node,
            slot: d.devpath.replace(/^\/dev\//, ''),
            source: 'proxmox',
            controller: d.used || 'Proxmox',
            model: [d.vendor, d.model].filter(Boolean).join(' ') || 'Disco fisico',
            serial: d.serial || '',
            type: d.type && d.type !== 'unknown' ? d.type.toUpperCase() : 'DISK',
            size: bytes(d.size),
            array: d.used || '—',
            stateLabel: d.health === 'FAILED' ? 'SMART GUASTO' : d.health === 'PASSED' ? 'SMART OK' : 'N/D',
            status: eff,
            tempC: typeof d.temp === 'number' ? d.temp : null,
            wearout: typeof d.wearout === 'number' ? d.wearout : null,
            notes: smartNotesOf(d),
            radar,
          };
          bays.push(item);
          map.set(id, item);
          if (!issueId && (eff === 'critical' || eff === 'warning' || (radar && radar.level !== 'ok')))
            issueId = id;
        }

        if (bays.length) {
          list.push({
            key: `${s.id}:${node}`,
            serverId: s.id,
            serverName: sName,
            node,
            controllers,
            bays,
          });
        }
      }
    }

    return { chassisList: list, byId: map, firstIssueId: issueId, arrayRisks: risks };
  }, [servers, thresholds]);

  const activeId = selectedId && byId.has(selectedId) ? selectedId : firstIssueId;
  const selected = activeId ? byId.get(activeId) || null : null;

  const copySerial = async (serial) => {
    try {
      await navigator.clipboard.writeText(serial);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  };

  const copySheet = async (disk) => {
    try {
      await navigator.clipboard.writeText(buildReplacementSheet(disk));
      setSheetCopied(true);
      setTimeout(() => setSheetCopied(false), 2200);
    } catch {
      /* ignore */
    }
  };

  if (!chassisList.length) {
    return (
      <div className="card p-10 text-center text-sm text-muted">
        Nessun disco fisico rilevato sui server collegati.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {arrayRisks.length > 0 && (
        <div className="space-y-2.5" role="region" aria-label="Rischi array RAID">
          {arrayRisks.map((r) => (
            <div
              key={`${r.serverId}:${r.id}`}
              className="flex items-start gap-3 rounded-2xl border border-crit/45 bg-crit/10 px-4 py-3.5 text-sm"
            >
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-crit" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-crit">
                    {r.doubleRisk ? 'Attenzione: rischio perdita array' : 'Array senza ridondanza completa'}
                  </span>
                  <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-muted">
                    {r.serverName} · {r.kind}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-fg/90">{r.message}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-3">
        {/* Mappa fisica dei bay per nodo */}
        <div className="space-y-5 xl:col-span-2">
          {chassisList.map((ch) => {
            const crit = ch.bays.filter((b) => b.status === 'critical').length;
            const warn = ch.bays.filter((b) => b.status === 'warning').length;
            return (
              <section key={ch.key} aria-label={`Chassis nodo ${ch.node}`} className="card overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-5 py-3.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-accent-text">
                      <Server className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-sm font-semibold">Nodo {ch.node}</h2>
                        {servers.length > 1 && (
                          <span className="truncate text-xs text-muted">· {ch.serverName}</span>
                        )}
                      </div>
                      {ch.controllers.length > 0 && (
                        <p className="truncate text-xs text-faint">{ch.controllers.join(' · ')}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-muted">
                      {ch.bays.length} {ch.bays.length === 1 ? 'bay' : 'bay'}
                    </span>
                    {crit > 0 && <StatusBadge status="critical" label={`${crit} critici`} />}
                    {warn > 0 && <StatusBadge status="warning" label={`${warn} attenzione`} />}
                    {!crit && !warn && <StatusBadge status="ok" label="Tutti sani" />}
                  </div>
                </div>

                {/* Frontale rack con gli slot dei dischi */}
                <div className="topo-canvas p-4 sm:p-5">
                  <div className="rounded-2xl border border-line-strong/80 bg-surface/75 p-3.5 shadow-inner backdrop-blur-sm">
                    <div className="mb-3 flex items-center justify-between px-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                      <span>Drive Bay Frontale</span>
                      <span className="font-mono">Clicca uno slot per i dettagli</span>
                    </div>
                    <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {ch.bays.map((b) => {
                        const isSelected = activeId === b.id;
                        const isCrit = b.status === 'critical' || b.radar?.level === 'urgent';
                        const isWarn =
                          !isCrit &&
                          (b.status === 'warning' || b.radar?.level === 'soon' || b.radar?.level === 'watch');
                        const worn = typeof b.wearout === 'number' ? 100 - b.wearout : null;
                        return (
                          <button
                            key={b.id}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => setSelectedId(b.id)}
                            className={`group relative flex flex-col gap-2 rounded-xl border bg-surface p-3 text-left transition ${
                              isSelected
                                ? 'border-[#3b82f6] ring-2 ring-[#3b82f6]/35 shadow-[0_0_20px_-6px_rgb(59_130_246/0.6)]'
                                : isCrit
                                  ? 'border-crit/50 bg-crit/[0.04] hover:border-crit'
                                  : isWarn
                                    ? 'border-warn/45 bg-warn/[0.03] hover:border-warn'
                                    : 'border-line hover:border-line-strong hover:bg-surface-2/70'
                            }`}
                          >
                            {/* Maniglia / LED di stato del caddy */}
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-fg">
                                <StatusDot status={b.status} size="h-2 w-2" pulse={isCrit} />
                                {b.slot}
                              </span>
                              <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-muted">
                                {b.type}
                              </span>
                            </div>

                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium text-fg">{b.model}</div>
                              <div className="truncate font-mono text-[10px] text-faint">
                                {b.serial ? `S/N ${b.serial}` : b.array}
                              </div>
                            </div>

                            <div className="mt-auto flex items-center justify-between gap-2 border-t border-line/70 pt-2 text-[11px]">
                              <span className="font-mono text-muted">{b.size}</span>
                              <div className="flex items-center gap-2">
                                {typeof b.tempC === 'number' && (
                                  <span
                                    className={`inline-flex items-center gap-0.5 font-mono ${
                                      b.tempC >= (thresholds?.diskTempCrit ?? 65)
                                        ? 'font-semibold text-crit'
                                        : b.tempC >= (thresholds?.diskTempWarn ?? 55)
                                          ? 'font-semibold text-warn'
                                          : 'text-muted'
                                    }`}
                                  >
                                    <Thermometer className="h-3 w-3" />
                                    {b.tempC}°C
                                  </span>
                                )}
                                {isCrit || isWarn ? (
                                  <span className={`font-medium ${isCrit ? 'text-crit' : 'text-warn'}`}>
                                    {(b.radar?.deltaBad ?? 0) > 0
                                      ? `+${b.radar?.deltaBad} SMART`
                                      : b.stateLabel}
                                  </span>
                                ) : (
                                  <span className="text-ok">OK</span>
                                )}
                              </div>
                            </div>

                            {worn !== null && (
                              <div className="flex items-center gap-2">
                                <Bar
                                  value={worn}
                                  warn={100 - (thresholds?.wearoutWarn ?? 20)}
                                  crit={100 - (thresholds?.wearoutCrit ?? 5)}
                                />
                                <span className="shrink-0 font-mono text-[10px] text-faint">
                                  {b.wearout}%
                                </span>
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>
            );
          })}
        </div>

        {/* Pannello laterale "Disco selezionato" (stile Screenshot 6) */}
        <aside className="card sticky top-20 p-5" aria-label="Disco selezionato">
          <div className="mb-4 flex items-center gap-2.5 border-b border-line pb-3">
            <span className="grid h-8 w-8 place-items-center rounded-xl border border-line bg-surface-2 text-accent-text">
              <HardDrive className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold">Disco selezionato</h2>
              <p className="text-xs text-muted">Dettaglio hardware per diagnosi e sostituzione</p>
            </div>
          </div>

          {!selected ? (
            <p className="py-10 text-center text-sm text-muted">
              Seleziona uno slot sul chassis per visualizzare modello, seriale, temperatura, usura SSD e stato
              RAID.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono text-xs text-accent-text">{selected.slot}</div>
                  <div className="mt-0.5 text-base font-semibold leading-snug">{selected.model}</div>
                  <div className="mt-1 text-xs text-muted">
                    {selected.serverName} · nodo {selected.node}
                  </div>
                </div>
                <StatusBadge status={selected.status} label={selected.stateLabel} />
              </div>

              {selected.radar && (
                <div
                  className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs ${
                    RADAR_STYLE[selected.radar.level]?.box || RADAR_STYLE.ok.box
                  }`}
                >
                  {selected.radar.level === 'ok' ? (
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold">
                      {selected.radar.label}
                      {(selected.radar.deltaBad ?? 0) > 0 && ` (+${selected.radar.deltaBad} errori SMART)`}
                    </div>
                    <p className="mt-0.5 text-fg/90">{selected.radar.reason}</p>
                  </div>
                </div>
              )}

              {selected.serial && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/80 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium uppercase tracking-wider text-faint">
                      Numero di serie (S/N)
                    </div>
                    <div className="truncate font-mono text-sm font-semibold text-fg">{selected.serial}</div>
                  </div>
                  <button
                    type="button"
                    className="btn-ghost shrink-0 px-2.5 py-1.5 text-xs"
                    onClick={() => copySerial(selected.serial)}
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copiato' : 'Copia'}
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-line bg-surface-2/60 p-3">
                  <div className="text-[10px] uppercase tracking-wider text-faint">Temperatura</div>
                  <div
                    className={`mt-1 font-mono text-lg font-semibold ${
                      typeof selected.tempC === 'number' && selected.tempC >= (thresholds?.diskTempCrit ?? 65)
                        ? 'text-crit'
                        : typeof selected.tempC === 'number' &&
                            selected.tempC >= (thresholds?.diskTempWarn ?? 55)
                          ? 'text-warn'
                          : 'text-fg'
                    }`}
                  >
                    {typeof selected.tempC === 'number' ? `${selected.tempC}°C` : '—'}
                  </div>
                </div>
                <div className="flex items-center justify-between rounded-xl border border-line bg-surface-2/60 p-3">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-faint">Vita SSD</div>
                    <div className="mt-1 font-mono text-lg font-semibold">
                      {typeof selected.wearout === 'number' ? `${selected.wearout}%` : '—'}
                    </div>
                  </div>
                  {typeof selected.wearout === 'number' && (
                    <RingGauge
                      value={selected.wearout}
                      size={38}
                      stroke={3.5}
                      invert
                      warn={thresholds?.wearoutWarn ?? 20}
                      crit={thresholds?.wearoutCrit ?? 5}
                    />
                  )}
                </div>
              </div>

              <dl className="divide-y divide-line/60 rounded-xl border border-line bg-surface-2/40 text-xs">
                {[
                  ['Tipo', selected.type],
                  ['Capacità', selected.size],
                  ['Array / Utilizzo', selected.array],
                  [
                    'Origine',
                    selected.source === 'hwraid' ? `Controller (${selected.controller})` : 'Proxmox SMART',
                  ],
                ].map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-2 px-3.5 py-2">
                    <dt className="text-muted">{k}</dt>
                    <dd className="truncate font-mono text-fg">{v}</dd>
                  </div>
                ))}
              </dl>

              {selected.notes && (
                <div className="flex items-start gap-2 rounded-xl border border-warn/35 bg-warn/10 px-3.5 py-2.5 text-xs text-warn">
                  <CircuitBoard className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{selected.notes}</span>
                </div>
              )}

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  className={`${selected.status === 'critical' || selected.radar?.level === 'urgent' || selected.radar?.level === 'soon' ? 'btn-primary' : 'btn-ghost'} w-full text-xs`}
                  onClick={() => copySheet(selected)}
                >
                  {sheetCopied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-ok" /> Scheda copiata! Pronta per WhatsApp o email
                    </>
                  ) : (
                    <>
                      <ClipboardList className="h-3.5 w-3.5" /> Copia scheda sostituzione per tecnico
                    </>
                  )}
                </button>

                {showServerLink && (
                  <Link to={`/servers/${selected.serverId}`} className="btn-ghost w-full text-xs">
                    Apri pagina del server <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
