import { diskStatus, hwDriveStatus, poolStatus } from '../../../../shared/health.js';
import { fullName } from '../../../../shared/servers.js';
import { bytes } from '../../format.js';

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
export function buildReplacementSheet(d) {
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

export function smartNotesOf(d) {
  const out = [];
  if (d.reallocated > 0) out.push(`${d.reallocated} settori riallocati`);
  if (d.pending > 0) out.push(`${d.pending} settori pendenti`);
  if (d.uncorrectable > 0) out.push(`${d.uncorrectable} settori non correggibili`);
  if (d.mediaErrors > 0) out.push(`${d.mediaErrors} errori media NVMe`);
  return out.join(', ');
}

/** Verdetto immediato in italiano semplice su cosa sta succedendo sul disco selezionato. */
export function describeDiskVerdict(d, thresholds) {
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

/** Costruisce lo stato normalizzato di chassis, bay fisici, array RAID e contatori. */
export function buildDriveBayModel(servers, thresholds) {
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
        const hasWarn = bays.some((b) => b.status === 'warning') || raids.some((r) => r.status === 'warning');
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
}
