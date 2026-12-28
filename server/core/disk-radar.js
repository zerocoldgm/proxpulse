// @ts-check
import { diskStatus, hwDriveStatus, poolStatus } from '../../shared/health.js';
import { fullName } from '../../shared/servers.js';

/**
 * Radar predittivo dei dischi e rilevamento sostituzione fisica (100% lato server VPS, zero carico
 * aggiuntivo sugli agent Proxmox).
 *
 * Traccia nel tempo per ogni numero di serie:
 *  - andamento errori SMART (settori riallocati, pendenti, non correggibili, media errors NVMe)
 *  - temperatura massima e vita residua SSD
 *  - mappatura slot → seriale per accorgersi automaticamente quando un disco viene sostituito fisicamente
 *  - rischio perdita array (es. RAID già degradato con altri dischi sullo stesso nodo a rischio)
 */
const MAX_POINTS = 30;
const MAX_DISKS = 500;
const MAX_SLOTS = 1000;
const MIN_RECORD_MS = 6 * 3600 * 1000;

/** @param {any} d */
function badCountOf(d) {
  return (
    (Number(d.reallocated) || 0) +
    (Number(d.pending) || 0) +
    (Number(d.uncorrectable) || 0) +
    (Number(d.mediaErrors) || 0)
  );
}

/** Estrae tutti i dischi fisici unici dallo snapshot con la chiave coerente con DriveBayView. */
function collectDrives(snap) {
  /** @type {any[]} */
  const out = [];
  const hwSerials = new Set();

  for (const h of snap.hwraid || []) {
    for (const d of h.drives || []) {
      const serial = String(d.serial || '').trim();
      if (serial) hwSerials.add(`${h.node}|${serial}`);
      out.push({
        key: `hw:${h.node}:${d.controller}:${d.slot}`,
        slotKey: `${snap.id}|hw|${h.node}|${d.controller}|${d.slot}`,
        source: 'hwraid',
        node: h.node,
        slot: d.controller === 'md' ? d.slot : `Slot ${d.slot}`,
        array: d.array || '',
        model: d.model || 'Disco RAID',
        serial,
        tempC: typeof d.tempC === 'number' ? d.tempC : null,
        wearout: typeof d.wearout === 'number' ? d.wearout : null,
        badCount: 0,
        raw: d,
      });
    }
  }

  for (const d of snap.disks || []) {
    const serial = String(d.serial || '').trim();
    if (serial && hwSerials.has(`${d.node}|${serial}`)) continue;
    out.push({
      key: `pve:${d.node}:${d.devpath}`,
      slotKey: `${snap.id}|pve|${d.node}|${d.devpath}`,
      source: 'proxmox',
      node: d.node,
      slot: String(d.devpath || '').replace(/^\/dev\//, ''),
      array: d.used || '',
      model: [d.vendor, d.model].filter(Boolean).join(' ') || 'Disco fisico',
      serial,
      tempC: typeof d.temp === 'number' ? d.temp : null,
      wearout: typeof d.wearout === 'number' ? d.wearout : null,
      badCount: badCountOf(d),
      raw: d,
    });
  }

  return out;
}

/** Classifica un singolo disco in linguaggio immediato (livello + consiglio chiaro). */
function adviseDrive(drive, history, thresholds) {
  const st =
    drive.source === 'hwraid' ? hwDriveStatus(drive.raw, thresholds) : diskStatus(drive.raw, thresholds);
  const points = history?.points || [];
  const firstBad = points.length ? points[0][1] : drive.badCount;
  const deltaBad = Math.max(0, drive.badCount - firstBad);
  const temps = points.map((p) => p[2]).filter((t) => typeof t === 'number');
  if (typeof drive.tempC === 'number') temps.push(drive.tempC);
  const maxTemp = temps.length ? Math.max(...temps) : null;

  const tempWarn = thresholds?.diskTempWarn ?? 55;
  const tempCrit = thresholds?.diskTempCrit ?? 65;
  const wearWarn = thresholds?.wearoutWarn ?? 20;
  const wearCrit = thresholds?.wearoutCrit ?? 5;

  if (st === 'critical') {
    let reason = 'Disco guasto o non più sano: sostituiscilo subito per proteggere i dati.';
    if (typeof drive.tempC === 'number' && drive.tempC >= tempCrit) {
      reason = `Temperatura critica (${drive.tempC}°C): rischio danno immediato, controlla ventole e raffreddamento.`;
    } else if (typeof drive.wearout === 'number' && drive.wearout <= wearCrit) {
      reason = `Vita residua SSD quasi esaurita (${drive.wearout}%): sostituiscilo al più presto.`;
    } else if (drive.raw?.uncorrectable > 0 || drive.raw?.mediaErrors > 0) {
      reason = 'Errori di lettura/scrittura non correggibili rilevati da SMART: sostituisci subito il disco.';
    }
    return {
      level: 'urgent',
      label: 'Sostituire subito',
      reason,
      deltaBad,
      badCount: drive.badCount,
      maxTemp,
    };
  }

  if (deltaBad > 0) {
    return {
      level: 'soon',
      label: 'Da sostituire presto',
      reason: `Errori SMART in aumento (+${deltaBad} rispetto ai giorni scorsi): ordina già il ricambio prima che ceda.`,
      deltaBad,
      badCount: drive.badCount,
      maxTemp,
    };
  }

  if (drive.badCount >= 5) {
    return {
      level: 'soon',
      label: 'Da sostituire presto',
      reason: `Rilevati ${drive.badCount} settori danneggiati/pendenti: prepara un disco di ricambio.`,
      deltaBad,
      badCount: drive.badCount,
      maxTemp,
    };
  }

  if (typeof drive.wearout === 'number' && drive.wearout <= wearWarn) {
    return {
      level: 'soon',
      label: 'Da sostituire presto',
      reason: `Vita residua SSD al ${drive.wearout}%: pianifica la sostituzione prima che scenda sotto il ${wearCrit}%.`,
      deltaBad,
      badCount: drive.badCount,
      maxTemp,
    };
  }

  if (typeof drive.tempC === 'number' && drive.tempC >= tempWarn) {
    return {
      level: 'watch',
      label: 'Da tenere d’occhio',
      reason: `Temperatura elevata (${drive.tempC}°C): verifica ventilazione e polvere nel server.`,
      deltaBad,
      badCount: drive.badCount,
      maxTemp,
    };
  }

  if (drive.badCount > 0 || st === 'warning') {
    return {
      level: 'watch',
      label: 'Da tenere d’occhio',
      reason:
        drive.badCount > 0
          ? `Presenta ${drive.badCount} ${drive.badCount === 1 ? 'settore anomalo' : 'settori anomali'} ma stabili: tienilo d’occhio.`
          : drive.raw?.notes || 'Stato non ottimale rilevato dal controller: verifica nei prossimi giorni.',
      deltaBad,
      badCount: drive.badCount,
      maxTemp,
    };
  }

  return {
    level: 'ok',
    label: 'Tutto ok',
    reason: 'Nessun segnale di usura anomala o errore SMART.',
    deltaBad: 0,
    badCount: 0,
    maxTemp,
  };
}

/** Rileva array/pool RAID già degradati, evidenziando il rischio doppio guasto se altri dischi sono deboli. */
function detectArrayRisks(snap, drives, byKey) {
  /** @type {any[]} */
  const risks = [];
  const weakOnNode = (node, excludeFailed = true) =>
    drives.filter((d) => {
      if (d.node !== node) return false;
      const adv = byKey[d.key];
      if (!adv || adv.level === 'ok') return false;
      if (excludeFailed && adv.level === 'urgent') return false;
      return true;
    });

  for (const p of snap.pools || []) {
    if (poolStatus(p) !== 'critical') continue;
    const pState = p.health || p.state || 'DEGRADED';
    const extraWeak = weakOnNode(p.node);
    risks.push({
      id: `zfs:${p.node}:${p.name}`,
      node: p.node,
      arrayName: p.name,
      kind: 'ZFS',
      severity: 'critical',
      doubleRisk: extraWeak.length > 0,
      message: extraWeak.length
        ? `Rischio perdita dati alto su pool "${p.name}" (${p.node}): è già ${pState} e ${extraWeak.length === 1 ? 'un altro disco mostra' : `${extraWeak.length} altri dischi mostrano`} segnali di degrado. Sostituisci subito il disco guasto.`
        : `Ridondanza ridotta su pool "${p.name}" (${p.node}, stato ${pState}): se cede un altro disco rischi la perdita dati. Sostituisci subito il disco guasto.`,
    });
  }

  for (const h of snap.hwraid || []) {
    for (const a of h.arrays || []) {
      if (a.health === 'ok') continue;
      const extraWeak = weakOnNode(h.node);
      risks.push({
        id: `hw:${h.node}:${a.controller}:${a.name}`,
        node: h.node,
        arrayName: a.name,
        kind: a.controller === 'md' ? 'mdadm' : 'RAID HW',
        severity: 'critical',
        doubleRisk: extraWeak.length > 0,
        message: extraWeak.length
          ? `Rischio perdita dati alto su array "${a.name}" (${h.node}): stato ${a.state} con altri dischi a rischio sullo stesso nodo. Sostituisci subito il disco guasto.`
          : `Ridondanza ridotta su array "${a.name}" (${h.node}, stato ${a.state}): sostituisci il disco guasto al più presto prima di un secondo guasto.`,
      });
    }
  }

  return risks;
}

/**
 * @param {{ store: ReturnType<typeof import('../lib/store.js').createStore> }} deps
 */
export function createDiskRadar({ store }) {
  const toNullMap = (obj) => {
    const out = Object.create(null);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      for (const [k, v] of Object.entries(obj)) out[k] = v;
    }
    return out;
  };

  const doc = store.document({
    file: 'disk-radar.json',
    delayMs: 2000,
    initial: () => ({ slots: Object.create(null), disks: Object.create(null) }),
    decode: (raw) => ({
      slots: toNullMap(raw?.slots),
      disks: toNullMap(raw?.disks),
    }),
    encode: (state) => state,
  });

  function prune(state) {
    const diskKeys = Object.keys(state.disks);
    if (diskKeys.length > MAX_DISKS) {
      diskKeys
        .sort((a, b) => (state.disks[a].lastSeen || '').localeCompare(state.disks[b].lastSeen || ''))
        .slice(0, diskKeys.length - MAX_DISKS)
        .forEach((k) => delete state.disks[k]);
    }
    const slotKeys = Object.keys(state.slots);
    if (slotKeys.length > MAX_SLOTS) {
      slotKeys
        .sort((a, b) => (state.slots[a].updatedAt || '').localeCompare(state.slots[b].updatedAt || ''))
        .slice(0, slotKeys.length - MAX_SLOTS)
        .forEach((k) => delete state.slots[k]);
    }
  }

  /**
   * Osserva uno snapshot raggiungibile: aggiorna lo storico SMART per seriale, rileva eventuali
   * sostituzioni fisiche di dischi e restituisce l'analisi predittiva + gli eventi di cambio disco.
   */
  function observe(server, snap, thresholds, now = new Date()) {
    const state = doc.get();
    const drives = collectDrives(snap);
    const nowIso = now.toISOString();
    const nowMs = now.getTime();
    let changed = false;
    /** @type {any[]} */
    const swapEvents = [];
    /** @type {Record<string, ReturnType<typeof adviseDrive>>} */
    const byKey = {};
    const counts = { urgent: 0, soon: 0, watch: 0, ok: 0 };

    for (const d of drives) {
      if (d.serial) {
        const prevSlot = Object.hasOwn(state.slots, d.slotKey) ? state.slots[d.slotKey] : null;
        if (prevSlot && prevSlot.serial && prevSlot.serial !== d.serial) {
          swapEvents.push({
            kind: 'disk_swapped',
            severity: 'info',
            category: 'disk',
            serverId: server.id,
            server: fullName(server),
            node: d.node,
            at: nowIso,
            message: `Disco sostituito su nodo ${d.node} (${d.slot}): S/N ${prevSlot.serial} → ${d.serial}${d.model ? ` (${d.model})` : ''}`,
          });
        }
        if (!prevSlot || prevSlot.serial !== d.serial || prevSlot.model !== d.model) {
          state.slots[d.slotKey] = {
            serverId: server.id,
            node: d.node,
            slot: d.slot,
            serial: d.serial,
            model: d.model,
            updatedAt: nowIso,
          };
          changed = true;
        }

        let hist = Object.hasOwn(state.disks, d.serial) ? state.disks[d.serial] : null;
        if (!hist) {
          hist = {
            serverId: server.id,
            node: d.node,
            slot: d.slot,
            model: d.model,
            firstSeen: nowIso,
            lastSeen: nowIso,
            points: [],
          };
          state.disks[d.serial] = hist;
          changed = true;
        }
        const lastPt = hist.points.at(-1);
        const shouldPush =
          !lastPt ||
          lastPt[1] !== d.badCount ||
          (typeof d.tempC === 'number' &&
            typeof lastPt[2] === 'number' &&
            Math.abs(d.tempC - lastPt[2]) >= 5) ||
          nowMs - lastPt[0] >= MIN_RECORD_MS;
        if (shouldPush) {
          hist.points.push([nowMs, d.badCount, d.tempC, d.wearout]);
          if (hist.points.length > MAX_POINTS) hist.points.splice(0, hist.points.length - MAX_POINTS);
          hist.lastSeen = nowIso;
          hist.node = d.node;
          hist.slot = d.slot;
          hist.serverId = server.id;
          changed = true;
        }
      }

      const adv = adviseDrive(
        d,
        d.serial && Object.hasOwn(state.disks, d.serial) ? state.disks[d.serial] : null,
        thresholds,
      );
      byKey[d.key] = adv;
      counts[adv.level]++;
    }

    if (changed) {
      prune(state);
      doc.changed();
    }

    const arrayRisks = detectArrayRisks(snap, drives, byKey);
    return {
      radar: { byKey, arrayRisks, summary: counts },
      swapEvents,
    };
  }

  /** Semina punti storici per un seriale (usato dalla modalità demo e dai test). */
  function seedSerial(serial, meta, points) {
    const state = doc.get();
    if (Object.hasOwn(state.disks, serial) && state.disks[serial]?.points?.length >= points.length) return;
    state.disks[serial] = {
      serverId: meta.serverId || '',
      node: meta.node || '',
      slot: meta.slot || '',
      model: meta.model || '',
      firstSeen: new Date(points[0]?.[0] || Date.now()).toISOString(),
      lastSeen: new Date(points.at(-1)?.[0] || Date.now()).toISOString(),
      points: points.slice(-MAX_POINTS),
    };
    doc.changed();
  }

  function forgetServer(serverId) {
    const state = doc.get();
    let changed = false;
    for (const [k, v] of Object.entries(state.slots)) {
      if (v.serverId === serverId) {
        delete state.slots[k];
        changed = true;
      }
    }
    if (changed) doc.changed();
  }

  return { observe, seedSerial, forgetServer };
}
