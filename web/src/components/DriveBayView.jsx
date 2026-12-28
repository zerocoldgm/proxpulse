import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  CircuitBoard,
  ClipboardList,
  Copy,
  Database,
  Flame,
  HardDrive,
  HelpCircle,
  LifeBuoy,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Thermometer,
} from 'lucide-react';
import { Bar, RingGauge, Segmented, StatusBadge, StatusDot } from './ui.jsx';
import { IssueRunbookModal } from './IssueRunbookModal.jsx';
import { notifyToast } from '../toast.jsx';
import { diskStatus, hwDriveStatus, poolStatus } from '../../../shared/health.js';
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
 * @property {number} reallocated
 * @property {number} pending
 * @property {number} uncorrectable
 * @property {number} mediaErrors
 * @property {string} notes
 * @property {{ level: 'ok' | 'watch' | 'soon' | 'urgent', label: string, reason: string, deltaBad?: number, badCount?: number, maxTemp?: number | null } | null} radar
 */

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

/** Verdetto immediato in italiano semplice su cosa sta succedendo sul disco selezionato. */
function describeDiskVerdict(d, thresholds) {
  const tempWarn = thresholds?.diskTempWarn ?? 55;
  const tempCrit = thresholds?.diskTempCrit ?? 65;
  const wearWarn = thresholds?.wearoutWarn ?? 20;
  const wearCrit = thresholds?.wearoutCrit ?? 5;

  const reasons = [];
  if (d.stateLabel === 'SMART GUASTO' || d.status === 'critical') {
    if (d.stateLabel === 'SMART GUASTO') reasons.push('Il test SMART segnala guasto hardware');
    else if (d.source === 'hwraid' && d.stateLabel && d.stateLabel !== 'OK')
      reasons.push(`Il controller RAID segnala stato "${d.stateLabel}"`);
  }
  if (d.notes) reasons.push(d.notes);
  if (typeof d.tempC === 'number' && d.tempC >= tempCrit)
    reasons.push(`Temperatura critica (${d.tempC}°C, soglia ${tempCrit}°C)`);
  else if (typeof d.tempC === 'number' && d.tempC >= tempWarn)
    reasons.push(`Temperatura elevata (${d.tempC}°C, soglia ${tempWarn}°C)`);

  if (typeof d.wearout === 'number' && d.wearout <= wearCrit)
    reasons.push(`SSD arrivato a fine vita (${d.wearout}% residuo)`);
  else if (typeof d.wearout === 'number' && d.wearout <= wearWarn)
    reasons.push(`SSD molto usurato (${d.wearout}% residuo)`);

  if (d.radar?.reason && !reasons.includes(d.radar.reason)) {
    reasons.push(d.radar.reason);
  }

  if (d.status === 'critical' || d.radar?.level === 'urgent') {
    return {
      tone: 'critical',
      title: d.radar?.label || 'Disco guasto · Sostituire subito',
      detail:
        reasons.join(' · ') ||
        'Questo disco sta fallendo: sostituiscilo al più presto per evitare perdita di dati.',
      urgent: true,
    };
  }
  if (d.status === 'warning' || d.radar?.level === 'soon' || d.radar?.level === 'watch') {
    return {
      tone: 'warning',
      title: d.radar?.label || 'Attenzione · Controlla questo disco',
      detail:
        reasons.join(' · ') ||
        'Rilevati segnali di usura o stress: pianifica la sostituzione prima che si guasti.',
      urgent: false,
    };
  }
  if (d.status === 'pending') {
    return {
      tone: 'pending',
      title: 'SMART non esposto direttamente',
      detail:
        'Probabile disco virtuale gestito da un controller RAID hardware: verifica i dischi fisici sotto il controller.',
      urgent: false,
    };
  }
  return {
    tone: 'ok',
    title: 'Disco sano · Tutto regolare',
    detail:
      'Nessun errore SMART rilevato, stato operativo regolare' +
      (typeof d.tempC === 'number' ? ` e temperatura nella norma (${d.tempC}°C).` : '.'),
    urgent: false,
  };
}

/**
 * Mappa fisica dei bay dischi per nodo, ordinata per priorità di guasto, con strip RAID integrata,
 * filtri rapidi e pannello laterale "Disco selezionato" con verdetto chiaro e guida 1-2-3.
 *
 * @param {{ servers: any[], thresholds: any, showServerLink?: boolean }} props
 */
export function DriveBayView({ servers, thresholds, showServerLink = true }) {
  const [selectedId, setSelectedId] = useState(/** @type {string | null} */ (null));
  const [bayFilter, setBayFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const [sheetCopied, setSheetCopied] = useState(false);
  const [guideIssue, setGuideIssue] = useState(/** @type {any | null} */ (null));
  const inspectorRef = useRef(/** @type {HTMLElement | null} */ (null));

  const { chassisList, byId, firstIssueId, arrayRisks, counts } = useMemo(() => {
    /** @type {{ key: string, serverId: string, serverName: string, node: string, controllers: string[], raids: { name: string, kind: string, status: string, label: string }[], bays: BayItem[], severityRank: number }[]} */
    const list = [];
    /** @type {Map<string, BayItem>} */
    const map = new Map();
    /** @type {string | null} */
    let issueId = null;
    /** @type {any[]} */
    const risks = [];
    let total = 0;
    let problemCount = 0;
    let stressCount = 0;
    let okCount = 0;

    const tempWarn = thresholds?.diskTempWarn ?? 55;
    const wearWarn = thresholds?.wearoutWarn ?? 20;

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
        /** @type {{ name: string, kind: string, status: string, label: string }[]} */
        const raids = [];
        const nodeHw = (s.hwraid || []).find((h) => h.node === node);
        const hwSerials = new Set();

        for (const p of (s.pools || []).filter((x) => x.node === node)) {
          raids.push({
            name: p.name,
            kind: 'ZFS',
            status: poolStatus(p),
            label: p.health || 'ONLINE',
          });
        }

        if (nodeHw) {
          for (const c of nodeHw.controllers || []) controllers.push(c.model || c.vendor);
          for (const a of nodeHw.arrays || []) {
            raids.push({
              name: a.name || a.id,
              kind: a.level || 'RAID',
              status: a.health || 'ok',
              label: a.state || 'OK',
            });
          }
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
              reallocated: 0,
              pending: 0,
              uncorrectable: 0,
              mediaErrors: 0,
              notes: d.notes || '',
              radar,
            };
            bays.push(item);
            map.set(id, item);
            total++;
            if (eff === 'critical' || eff === 'warning' || (radar && radar.level !== 'ok')) {
              problemCount++;
              if (!issueId) issueId = id;
            } else if (eff === 'ok') {
              okCount++;
            }
            if (
              (typeof item.tempC === 'number' && item.tempC >= tempWarn) ||
              (typeof item.wearout === 'number' && item.wearout <= wearWarn)
            ) {
              stressCount++;
            }
          }
        }

        for (const d of (s.disks || []).filter((x) => x.node === node)) {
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
            reallocated: Number(d.reallocated) || 0,
            pending: Number(d.pending) || 0,
            uncorrectable: Number(d.uncorrectable) || 0,
            mediaErrors: Number(d.mediaErrors) || 0,
            notes: smartNotesOf(d),
            radar,
          };
          bays.push(item);
          map.set(id, item);
          total++;
          if (eff === 'critical' || eff === 'warning' || (radar && radar.level !== 'ok')) {
            problemCount++;
            if (!issueId) issueId = id;
          } else if (eff === 'ok') {
            okCount++;
          }
          if (
            (typeof item.tempC === 'number' && item.tempC >= tempWarn) ||
            (typeof item.wearout === 'number' && item.wearout <= wearWarn)
          ) {
            stressCount++;
          }
        }

        if (bays.length) {
          // Ordina i dischi dentro lo chassis: prima i guasti/attenzione, poi per slot
          const bRank = { critical: 0, warning: 1, pending: 2, ok: 3 };
          bays.sort((a, b) => bRank[a.status] - bRank[b.status] || a.slot.localeCompare(b.slot, 'it'));
          const hasCrit =
            bays.some((b) => b.status === 'critical') || raids.some((r) => r.status === 'critical');
          const hasWarn =
            bays.some((b) => b.status === 'warning') || raids.some((r) => r.status === 'warning');
          list.push({
            key: `${s.id}:${node}`,
            serverId: s.id,
            serverName: sName,
            node,
            controllers,
            raids,
            bays,
            severityRank: hasCrit ? 0 : hasWarn ? 1 : 2,
          });
        }
      }
    }

    // Nodi con problemi sempre in cima per lettura immediata
    list.sort((a, b) => a.severityRank - b.severityRank || a.serverName.localeCompare(b.serverName, 'it'));

    return {
      chassisList: list,
      byId: map,
      firstIssueId: issueId || list[0]?.bays[0]?.id || null,
      arrayRisks: risks,
      counts: { total, problems: problemCount, stress: stressCount, ok: okCount },
    };
  }, [servers, thresholds]);

  const tempWarn = thresholds?.diskTempWarn ?? 55;
  const tempCrit = thresholds?.diskTempCrit ?? 65;
  const wearWarn = thresholds?.wearoutWarn ?? 20;
  const wearCrit = thresholds?.wearoutCrit ?? 5;

  const needle = search.trim().toLowerCase();
  const visibleChassis = useMemo(() => {
    return chassisList
      .map((ch) => {
        const bays = ch.bays.filter((b) => {
          const isProb =
            b.status === 'critical' || b.status === 'warning' || (b.radar && b.radar.level !== 'ok');
          const isStress =
            (typeof b.tempC === 'number' && b.tempC >= tempWarn) ||
            (typeof b.wearout === 'number' && b.wearout <= wearWarn);
          if (bayFilter === 'problems' && !isProb) return false;
          if (bayFilter === 'stress' && !isStress) return false;
          if (bayFilter === 'ok' && (b.status !== 'ok' || isProb)) return false;
          if (needle) {
            const hay = `${b.slot} ${b.model} ${b.serial} ${b.node} ${b.serverName} ${b.array}`.toLowerCase();
            if (!hay.includes(needle)) return false;
          }
          return true;
        });
        return { ...ch, bays };
      })
      .filter((ch) => ch.bays.length > 0);
  }, [chassisList, bayFilter, needle, tempWarn, wearWarn]);

  const activeId = selectedId && byId.has(selectedId) ? selectedId : firstIssueId;
  const selected = activeId ? byId.get(activeId) || null : null;
  const verdict = selected ? describeDiskVerdict(selected, thresholds) : null;

  const pickDisk = (id) => {
    setSelectedId(id);
    setCopied(false);
    setSheetCopied(false);
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      setTimeout(() => {
        inspectorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 40);
    }
  };

  const copySerial = async (serial) => {
    try {
      await navigator.clipboard.writeText(serial);
      setCopied(true);
      notifyToast(`Seriale ${serial} copiato negli appunti`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  };

  const copySheet = async (disk) => {
    try {
      await navigator.clipboard.writeText(buildReplacementSheet(disk));
      setSheetCopied(true);
      notifyToast('Scheda sostituzione disco copiata per il tecnico');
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

  const tempBarPct =
    selected && typeof selected.tempC === 'number'
      ? Math.max(8, Math.min(100, Math.round((selected.tempC / 75) * 100)))
      : 0;

  return (
    <div className="space-y-4">
      {/* Unica fascia compatta di rischio RAID (non schiaccia i Drive Bay verso il basso!) */}
      {arrayRisks.length > 0 && (
        <div
          role="region"
          aria-label="Rischi array RAID"
          className="card relative overflow-hidden px-4 py-3 text-xs"
        >
          <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-crit" />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pl-2">
            <span className="inline-flex shrink-0 items-center gap-1.5 font-bold text-crit">
              <AlertTriangle className="h-4 w-4" />
              {arrayRisks.length === 1
                ? 'Rischio array RAID:'
                : `${arrayRisks.length} array RAID senza ridondanza:`}
            </span>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              {arrayRisks.map((r) => (
                <span
                  key={`${r.serverId}:${r.id}`}
                  title={r.message}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-crit/35 bg-crit/[0.08] px-2.5 py-1 text-[11px] text-fg"
                >
                  <span className="font-mono font-semibold text-crit">{r.kind}</span>
                  <span className="truncate">{r.message}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Barra di filtro e ricerca leggera */}
      {counts.total > 2 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <Segmented
            label="Filtra bay dischi"
            className="flex-wrap"
            value={bayFilter}
            onChange={setBayFilter}
            options={[
              ['all', `Tutti (${counts.total})`],
              ['problems', `Con problemi (${counts.problems})`],
              ['stress', `Caldi / Usurati (${counts.stress})`],
              ['ok', `Sani (${counts.ok})`],
            ]}
          />
          <div className="relative w-full sm:w-60">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cerca slot, modello, seriale…"
              aria-label="Cerca tra i bay dischi"
              className="input w-full rounded-full py-1.5 pl-8 text-xs"
            />
          </div>
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-12">
        {/* Mappa fisica dei bay per nodo (7 colonne su desktop) */}
        <div className="space-y-4 xl:col-span-7">
          {visibleChassis.length === 0 && (
            <div className="card p-8 text-center text-sm text-muted">
              Nessun disco corrisponde al filtro selezionato.
            </div>
          )}

          {visibleChassis.map((ch) => {
            const crit = ch.bays.filter((b) => b.status === 'critical').length;
            const warn = ch.bays.filter((b) => b.status === 'warning').length;
            return (
              <section
                key={ch.key}
                aria-label={`Chassis nodo ${ch.node}`}
                className="card relative overflow-hidden"
              >
                <span
                  aria-hidden="true"
                  className={`absolute inset-x-0 top-0 h-[2px] ${
                    crit > 0 ? 'bg-crit' : warn > 0 ? 'bg-warn' : 'bg-ok/75'
                  }`}
                />
                <div className="space-y-2 border-b border-line/70 bg-surface px-5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl ${
                          crit > 0
                            ? 'bg-crit/12 text-crit'
                            : warn > 0
                              ? 'bg-warn/12 text-warn'
                              : 'bg-accent/12 text-accent-text'
                        }`}
                      >
                        <Server className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="truncate text-sm font-bold">Nodo {ch.node}</h2>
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
                      <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-muted">
                        {ch.bays.length} dischi
                      </span>
                      {crit > 0 && <StatusBadge status="critical" label={`${crit} guasti`} />}
                      {warn > 0 && <StatusBadge status="warning" label={`${warn} attenzione`} />}
                      {!crit && !warn && <StatusBadge status="ok" label="Tutti sani" />}
                    </div>
                  </div>

                  {/* Strip visuale degli array RAID / ZFS di questo nodo */}
                  {ch.raids.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-faint">
                        <Database className="h-3 w-3" /> RAID:
                      </span>
                      {ch.raids.map((r) => (
                        <span
                          key={r.kind + r.name}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 font-mono text-[11px] ${
                            r.status === 'critical'
                              ? 'border-crit/40 bg-crit/10 font-semibold text-crit'
                              : r.status === 'warning'
                                ? 'border-warn/40 bg-warn/10 font-semibold text-warn'
                                : 'border-line/70 bg-surface-2/80 text-muted'
                          }`}
                        >
                          <StatusDot status={r.status} size="h-1.5 w-1.5" pulse={r.status === 'critical'} />
                          <span>
                            {r.kind} {r.name} · {r.label}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Frontale rack con slot hot-swap realistici e maniglia laterale */}
                <div className="topo-canvas p-3.5 sm:p-4">
                  <div className="rounded-2xl border border-line/80 bg-surface/75 p-3 shadow-inner backdrop-blur-sm">
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                      <span>Drive Bay Frontale</span>
                      <span className="font-mono text-accent-text/90">Clicca un bay per ispezionare →</span>
                    </div>
                    <div className="grid gap-2.5 sm:grid-cols-2">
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
                            onClick={() => pickDisk(b.id)}
                            className={`group relative flex flex-col gap-2 overflow-hidden rounded-xl border py-3 pl-4 pr-3 text-left transition-all duration-200 ${
                              isSelected
                                ? 'border-[#3b82f6] bg-accent/[0.11] ring-2 ring-[#3b82f6]/40 shadow-[0_0_28px_-6px_rgb(59_130_246/0.75)]'
                                : isCrit
                                  ? 'border-crit/45 bg-crit/[0.05] hover:-translate-y-0.5 hover:border-crit'
                                  : isWarn
                                    ? 'border-warn/40 bg-warn/[0.04] hover:-translate-y-0.5 hover:border-warn'
                                    : 'border-line/80 bg-surface/95 hover:-translate-y-0.5 hover:border-line-strong hover:bg-surface-2/80'
                            }`}
                          >
                            {/* Linguetta metallica sinistra stile caddy hot-swap enterprise */}
                            <span
                              aria-hidden="true"
                              className={`absolute inset-y-2 left-1.5 w-1 rounded-full transition-colors ${
                                isSelected
                                  ? 'bg-[#3b82f6]'
                                  : isCrit
                                    ? 'bg-crit'
                                    : isWarn
                                      ? 'bg-warn'
                                      : 'bg-ok/75'
                              }`}
                            />

                            {/* Intestazione bay: LED + Slot + Badge SELEZIONATO o Tipo */}
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-2 font-mono text-xs font-bold text-fg">
                                <StatusDot status={b.status} size="h-2.5 w-2.5" pulse={isCrit} />
                                {b.slot}
                              </span>
                              <div className="flex items-center gap-1.5">
                                {isSelected && (
                                  <span className="rounded-full bg-[#2563eb] px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white">
                                    Selezionato
                                  </span>
                                )}
                                <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted">
                                  {b.type}
                                </span>
                              </div>
                            </div>

                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-fg">{b.model}</div>
                              <div className="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-faint">
                                <span className="truncate font-mono">
                                  {b.serial ? `S/N ${b.serial}` : b.array}
                                </span>
                                <span className="shrink-0 font-mono text-muted">{b.size}</span>
                              </div>
                            </div>

                            {/* Stato sintetico chiaro + Temperatura */}
                            <div className="mt-auto flex items-center justify-between gap-2 border-t border-line/60 pt-2 text-[11px]">
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  isCrit
                                    ? 'text-crit'
                                    : isWarn
                                      ? 'text-warn'
                                      : b.status === 'pending'
                                        ? 'text-muted'
                                        : 'text-ok'
                                }`}
                              >
                                {isCrit
                                  ? (b.radar?.deltaBad ?? 0) > 0
                                    ? `GUASTO (+${b.radar?.deltaBad} SMART)`
                                    : b.stateLabel
                                  : isWarn
                                    ? b.radar?.label || 'Attenzione'
                                    : b.status === 'pending'
                                      ? 'N/D'
                                      : 'Sano'}
                              </span>
                              <div className="flex items-center gap-2">
                                {typeof b.tempC === 'number' && (
                                  <span
                                    className={`inline-flex items-center gap-0.5 font-mono ${
                                      b.tempC >= tempCrit
                                        ? 'font-bold text-crit'
                                        : b.tempC >= tempWarn
                                          ? 'font-bold text-warn'
                                          : 'text-muted'
                                    }`}
                                  >
                                    <Thermometer className="h-3 w-3" />
                                    {b.tempC}°C
                                  </span>
                                )}
                                {typeof b.wearout === 'number' && (
                                  <span
                                    className={`font-mono ${
                                      b.wearout <= wearCrit
                                        ? 'font-bold text-crit'
                                        : b.wearout <= wearWarn
                                          ? 'font-bold text-warn'
                                          : 'text-muted'
                                    }`}
                                  >
                                    SSD {b.wearout}%
                                  </span>
                                )}
                              </div>
                            </div>

                            {worn !== null && (
                              <Bar value={worn} warn={100 - wearWarn} crit={100 - wearCrit} />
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

        {/* Pannello laterale "Disco selezionato" sticky con transizione fluida ad ogni clic */}
        <aside
          ref={inspectorRef}
          className="card sticky top-20 relative overflow-hidden xl:col-span-5"
          aria-label="Disco selezionato"
        >
          <span
            aria-hidden="true"
            className={`absolute inset-x-0 top-0 h-[2px] ${
              verdict?.tone === 'critical' ? 'bg-crit' : verdict?.tone === 'warning' ? 'bg-warn' : 'bg-accent'
            }`}
          />
          {/* Intestazione ispettore */}
          <div className="flex items-center justify-between gap-2 border-b border-line/70 bg-surface-2/50 px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-xl bg-accent/15 text-accent-text">
                <HardDrive className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-bold">Disco selezionato</h2>
                <p className="text-[11px] text-muted">Diagnosi immediata e azioni guidate</p>
              </div>
            </div>
            {selected && (
              <span className="rounded-lg border border-accent/35 bg-accent/10 px-2.5 py-0.5 font-mono text-xs font-bold text-accent-text">
                {selected.slot}
              </span>
            )}
          </div>

          {!selected || !verdict ? (
            <p className="px-5 py-12 text-center text-sm text-muted">
              Clicca su un qualsiasi disco a sinistra per vedere subito cosa sta succedendo, temperatura,
              errori SMART e guida alla sostituzione.
            </p>
          ) : (
            <div key={selected.id} className="pp-enter space-y-4 p-5">
              {/* 1. VERDETTO IMMEDIATO A SEMAFORO: COSA STA SUCCEDENDO */}
              <div
                className={`rounded-2xl border p-4 ${
                  verdict.tone === 'critical'
                    ? 'border-crit/50 bg-gradient-to-br from-crit/18 via-crit/[0.07] to-surface'
                    : verdict.tone === 'warning'
                      ? 'border-warn/45 bg-gradient-to-br from-warn/15 via-warn/[0.05] to-surface'
                      : verdict.tone === 'ok'
                        ? 'border-ok/40 bg-gradient-to-br from-ok/12 via-ok/[0.04] to-surface'
                        : 'border-line bg-surface-2/50'
                }`}
              >
                <div className="flex items-start gap-3">
                  <span
                    className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${
                      verdict.tone === 'critical'
                        ? 'border-crit/50 bg-crit/20 text-crit'
                        : verdict.tone === 'warning'
                          ? 'border-warn/45 bg-warn/20 text-warn'
                          : verdict.tone === 'ok'
                            ? 'border-ok/40 bg-ok/15 text-ok'
                            : 'border-line bg-surface-3 text-muted'
                    }`}
                  >
                    {verdict.tone === 'critical' ? (
                      <ShieldAlert className="h-5 w-5" />
                    ) : verdict.tone === 'warning' ? (
                      <AlertTriangle className="h-5 w-5" />
                    ) : verdict.tone === 'ok' ? (
                      <ShieldCheck className="h-5 w-5" />
                    ) : (
                      <HelpCircle className="h-5 w-5" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted">
                      Stato di questo disco
                    </div>
                    <div
                      className={`mt-0.5 text-base font-bold leading-snug ${
                        verdict.tone === 'critical'
                          ? 'text-crit'
                          : verdict.tone === 'warning'
                            ? 'text-warn'
                            : verdict.tone === 'ok'
                              ? 'text-ok'
                              : 'text-fg'
                      }`}
                    >
                      {verdict.title}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-fg/90">{verdict.detail}</p>
                  </div>
                </div>
              </div>

              {/* Identità del disco */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-base font-bold leading-snug text-fg">{selected.model}</div>
                  <div className="mt-0.5 text-xs text-muted">
                    {selected.serverName} · nodo <strong className="text-fg">{selected.node}</strong> ·{' '}
                    <span className="font-mono">{selected.size}</span> ({selected.type})
                  </div>
                </div>
                <StatusBadge status={selected.status} label={selected.stateLabel} />
              </div>

              {/* 2. TRE INDICATORI VISUALI (SMART · TEMPERATURA · VITA SSD) */}
              <div className="grid grid-cols-3 gap-2">
                {/* SMART */}
                <div className="min-w-0 rounded-xl border border-line bg-surface-2/60 p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">SMART</div>
                  <div
                    className={`mt-1.5 text-sm font-bold ${
                      selected.status === 'critical'
                        ? 'text-crit'
                        : selected.status === 'warning'
                          ? 'text-warn'
                          : selected.status === 'ok'
                            ? 'text-ok'
                            : 'text-muted'
                    }`}
                  >
                    {selected.stateLabel === 'SMART GUASTO'
                      ? 'GUASTO'
                      : selected.status === 'ok'
                        ? 'OK'
                        : selected.stateLabel}
                  </div>
                  <div className="mt-1 text-[10px] text-muted">
                    {selected.reallocated + selected.pending + selected.uncorrectable + selected.mediaErrors >
                    0
                      ? `${selected.reallocated + selected.pending + selected.uncorrectable + selected.mediaErrors} errori`
                      : '0 errori'}
                  </div>
                </div>

                {/* Temperatura con barra termica */}
                <div className="rounded-xl border border-line bg-surface-2/60 p-3">
                  <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-faint">
                    <Flame className="h-3 w-3" /> Temp.
                  </div>
                  <div
                    className={`mt-1 font-mono text-base font-bold ${
                      typeof selected.tempC === 'number' && selected.tempC >= tempCrit
                        ? 'text-crit'
                        : typeof selected.tempC === 'number' && selected.tempC >= tempWarn
                          ? 'text-warn'
                          : 'text-fg'
                    }`}
                  >
                    {typeof selected.tempC === 'number' ? `${selected.tempC}°C` : '—'}
                  </div>
                  {typeof selected.tempC === 'number' ? (
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
                      <div
                        className={`h-full rounded-full ${
                          selected.tempC >= tempCrit
                            ? 'bg-crit'
                            : selected.tempC >= tempWarn
                              ? 'bg-warn'
                              : 'bg-ok'
                        }`}
                        style={{ width: `${tempBarPct}%` }}
                      />
                    </div>
                  ) : (
                    <div className="mt-1 text-[10px] text-faint">Non rilevata</div>
                  )}
                </div>

                {/* Vita SSD con anello circolare */}
                <div className="flex flex-col justify-between rounded-xl border border-line bg-surface-2/60 p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                    Vita SSD
                  </div>
                  {typeof selected.wearout === 'number' ? (
                    <div className="mt-1 flex items-center justify-between gap-1">
                      <span
                        className={`font-mono text-base font-bold ${
                          selected.wearout <= wearCrit
                            ? 'text-crit'
                            : selected.wearout <= wearWarn
                              ? 'text-warn'
                              : 'text-ok'
                        }`}
                      >
                        {selected.wearout}%
                      </span>
                      <RingGauge
                        value={selected.wearout}
                        size={30}
                        stroke={3}
                        invert
                        warn={wearWarn}
                        crit={wearCrit}
                      />
                    </div>
                  ) : (
                    <div className="mt-1 text-xs font-medium text-muted">
                      {selected.type === 'HDD' ? 'Meccanico' : '—'}
                    </div>
                  )}
                </div>
              </div>

              {/* Contatori SMART dettagliati se presenti */}
              {selected.notes && (
                <div className="flex items-start gap-2 rounded-xl border border-warn/40 bg-warn/10 px-3.5 py-2.5 text-xs text-warn">
                  <CircuitBoard className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <span className="font-semibold">Dettaglio errori SMART / RAID: </span>
                    <span className="text-fg/90">{selected.notes}</span>
                  </div>
                </div>
              )}

              {/* 3. MINI-GUIDA "COSA FARE ADESSO" se il disco ha un problema */}
              {(verdict.tone === 'critical' || verdict.tone === 'warning') && (
                <div className="rounded-2xl border border-accent/30 bg-accent/[0.05] p-3.5 text-xs">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="font-bold text-fg">Cosa fare adesso (3 passi semplici)</span>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 font-semibold text-accent-text hover:underline"
                      onClick={() =>
                        setGuideIssue({
                          severity: verdict.tone === 'critical' ? 'critical' : 'warning',
                          category: 'disk',
                          server: selected.serverName,
                          node: selected.node,
                          target: selected.slot,
                          message: `${verdict.title}: ${selected.slot} (${selected.model}${selected.serial ? `, S/N ${selected.serial}` : ''})`,
                        })
                      }
                    >
                      <LifeBuoy className="h-3.5 w-3.5" /> Guida completa
                    </button>
                  </div>
                  <ol className="space-y-1.5 text-fg/90">
                    <li className="flex items-start gap-2">
                      <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent-2 text-[10px] font-bold text-white">
                        1
                      </span>
                      <span>
                        Verifica che i backup siano aggiornati e controlla l'array{' '}
                        <strong className="font-mono text-fg">{selected.array}</strong>.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent-2 text-[10px] font-bold text-white">
                        2
                      </span>
                      <span>
                        Copia la <strong>scheda tecnica qui sotto</strong> (contiene già modello e seriale)
                        per il ricambio.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent-2 text-[10px] font-bold text-white">
                        3
                      </span>
                      <span>
                        Sostituisci il disco in <strong className="font-mono">{selected.slot}</strong> su{' '}
                        <strong>{selected.node}</strong>: ProxPulse rileva il cambio e registra l'evento.
                      </span>
                    </li>
                  </ol>
                </div>
              )}

              {/* 4. SERIALE COPIABILE IN EVIDENZA */}
              {selected.serial && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/80 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                      Numero di serie (S/N)
                    </div>
                    <div className="truncate font-mono text-sm font-bold text-fg">{selected.serial}</div>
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

              {/* 5. SCHEDA DATI HARDWARE COMPATTA */}
              <dl className="grid grid-cols-2 gap-2 text-xs">
                {[
                  ['Posizione', selected.slot],
                  ['Array / Utilizzo', selected.array],
                  ['Capacità · Tipo', `${selected.size} · ${selected.type}`],
                  [
                    'Sorgente',
                    selected.source === 'hwraid' ? `Controller (${selected.controller})` : 'Proxmox SMART',
                  ],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl border border-line bg-surface-2/40 px-3 py-2">
                    <dt className="text-[10px] uppercase tracking-wider text-faint">{k}</dt>
                    <dd className="mt-0.5 truncate font-mono font-medium text-fg">{v}</dd>
                  </div>
                ))}
              </dl>

              {/* Azioni finali */}
              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  className={`${verdict.tone === 'critical' || verdict.tone === 'warning' ? 'btn-primary' : 'btn-ghost'} w-full text-xs`}
                  onClick={() => copySheet(selected)}
                >
                  {sheetCopied ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 text-ok" /> Scheda copiata! Pronta per WhatsApp o
                      email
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

      <IssueRunbookModal
        key={guideIssue ? guideIssue.message : 'none'}
        issue={guideIssue}
        onClose={() => setGuideIssue(null)}
      />
    </div>
  );
}
