import { config } from '../config.js';

/** Severità in ordine crescente. */
export const SEVERITY = { ok: 0, info: 1, warning: 2, critical: 3, offline: 4 };

const POOL_OK = new Set(['ONLINE']);
const POOL_CRIT = new Set(['FAULTED', 'UNAVAIL', 'SUSPENDED', 'REMOVED']);
const DEVICE_OK = new Set(['ONLINE', 'AVAIL', 'INUSE', '']);

function nonZero(v) {
  const s = String(v ?? '0').trim();
  return s !== '' && s !== '0';
}

/** Cerca i dispositivi problematici nell'albero vdev di un pool. */
export function findBadDevices(devices, path = []) {
  const bad = [];
  for (const d of devices || []) {
    const errs = nonZero(d.read) || nonZero(d.write) || nonZero(d.cksum);
    const state = String(d.state || '').toUpperCase();
    if (!DEVICE_OK.has(state) || (d.leaf && errs)) {
      bad.push({
        name: d.name,
        state,
        read: d.read,
        write: d.write,
        cksum: d.cksum,
        msg: d.msg,
        leaf: d.leaf,
        path: [...path, d.name],
      });
    }
    bad.push(...findBadDevices(d.children, [...path, d.name]));
  }
  return bad;
}

const fmtTime = (iso) =>
  new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });
const pct = (used, total) => (total ? (used / total) * 100 : 0);

/** Calcola problemi e stato complessivo di uno snapshot. */
export function evaluate(snapshot) {
  const issues = [];
  const add = (severity, category, message, extra = {}) =>
    issues.push({ severity, category, message, ...extra });
  const t = config.thresholds;

  if (snapshot.awaitingAgent) {
    add('info', 'agent', snapshot.error);
    return { status: 'pending', issues };
  }
  if (!snapshot.reachable) {
    const what = snapshot.mode === 'agent' ? 'Server offline' : 'Server non raggiungibile';
    add('offline', 'server', `${what}: ${snapshot.error}`, { id: 'offline' });
    // in modalità agent l'avviso "agent non risponde" è già compreso in "server offline"
    evaluateHwRaid(snapshot.hwraid, add, { skipStale: snapshot.mode === 'agent' });
    return { status: 'offline', issues };
  }

  for (const n of snapshot.nodes) {
    if (!n.online) add('critical', 'node', `Nodo ${n.name} offline`, { node: n.name });
  }
  if (snapshot.cluster && snapshot.cluster.quorate === false) {
    add('critical', 'cluster', `Il cluster ${snapshot.cluster.name} ha perso il quorum`);
  }

  for (const d of snapshot.disks) {
    const label = `${d.devpath} (${[d.vendor, d.model].filter(Boolean).join(' ') || 'disco'}${d.serial ? `, S/N ${d.serial}` : ''})`;
    if (d.health === 'FAILED') {
      add('critical', 'disk', `Disco guasto (SMART FAILED): ${label}`, { node: d.node, target: d.devpath });
    }
    if (d.wearout !== null && d.wearout <= t.wearoutCrit) {
      add('critical', 'disk', `SSD a fine vita (${d.wearout}% residuo): ${label}`, {
        node: d.node,
        target: d.devpath,
      });
    } else if (d.wearout !== null && d.wearout <= t.wearoutWarn) {
      add('warning', 'disk', `SSD molto usurato (${d.wearout}% residuo): ${label}`, {
        node: d.node,
        target: d.devpath,
      });
    }
  }

  for (const p of snapshot.pools) {
    const where = { node: p.node, target: p.name };
    if (POOL_CRIT.has(p.health)) add('critical', 'raid', `Pool ZFS ${p.name} in stato ${p.health}`, where);
    else if (!POOL_OK.has(p.health))
      add(
        'critical',
        'raid',
        `Pool ZFS ${p.name} ${p.health === 'DEGRADED' ? 'DEGRADATO: ridondanza persa' : `in stato ${p.health}`}`,
        where,
      );

    for (const b of findBadDevices(p.devices)) {
      if (b.state && !DEVICE_OK.has(b.state)) {
        if (b.leaf)
          add(
            'critical',
            'raid',
            `Disco ${b.name} nel pool ${p.name}: ${b.state}${b.msg ? ` (${b.msg})` : ''}`,
            { ...where, id: `zfs|${p.node}|${p.name}|${b.name}|${b.state}` },
          );
      } else {
        add(
          'warning',
          'raid',
          `Errori I/O sul disco ${b.name} nel pool ${p.name} (read ${b.read}, write ${b.write}, cksum ${b.cksum})`,
          { ...where, id: `zfs-err|${p.node}|${p.name}|${b.name}` },
        );
      }
    }
    if (p.errors && !/no known data errors/i.test(p.errors)) {
      add('warning', 'raid', `Pool ${p.name}: ${p.errors}`, where);
    }
    const cap = pct(p.alloc, p.size);
    if (cap >= t.storageCrit) add('critical', 'storage', `Pool ${p.name} pieno al ${cap.toFixed(0)}%`, where);
    else if (cap >= t.storageWarn)
      add('warning', 'storage', `Pool ${p.name} pieno al ${cap.toFixed(0)}%`, where);
  }

  if (snapshot.ceph && snapshot.ceph.health !== 'HEALTH_OK') {
    add(
      snapshot.ceph.health === 'HEALTH_ERR' ? 'critical' : 'warning',
      'raid',
      `Ceph: ${snapshot.ceph.health}${snapshot.ceph.checks.length ? ` (${snapshot.ceph.checks.join(', ')})` : ''}`,
    );
  }

  for (const s of snapshot.storages) {
    const where = { node: s.node, target: s.name };
    if (s.error) add('critical', 'storage', `Datastore ${s.name}: ${s.error}`, where);
    else if (!s.active) add('warning', 'storage', `Storage ${s.name} non attivo su ${s.node}`, where);
    const used = pct(s.used, s.total);
    if (used >= t.storageCrit)
      add('critical', 'storage', `Storage ${s.name} pieno al ${used.toFixed(0)}%`, where);
    else if (used >= t.storageWarn)
      add('warning', 'storage', `Storage ${s.name} pieno al ${used.toFixed(0)}%`, where);
  }

  const since = Date.now() / 1000 - t.failedTaskHours * 3600;
  for (const task of snapshot.failedTasks || []) {
    if (task.starttime < since) continue;
    const isBackup = /vzdump|backup|verif|sync|garbage|prune/i.test(task.type);
    add(
      isBackup ? 'warning' : 'info',
      'task',
      `Task ${task.type}${task.id ? ` ${task.id}` : ''} fallito su ${task.node}: ${task.status}`,
      { node: task.node },
    );
  }

  evaluateBackups(snapshot.backups, add, t, new Set(snapshot.backupIgnore || []));

  for (const f of snapshot.forecasts || []) {
    if (f.alert)
      add('warning', 'storage', `${f.label} si riempirà in circa ${f.daysToFull} giorni (al ritmo attuale)`, {
        node: f.node,
        target: f.name,
        id: `forecast|${f.key}`,
      });
  }

  evaluateHwRaid(snapshot.hwraid, add, { skipStale: snapshot.mode === 'agent' });

  const offlineNodes = new Set(snapshot.nodes.filter((n) => !n.online).map((n) => n.name));
  for (const a of snapshot.agentNodes || []) {
    if (a.stale && !offlineNodes.has(a.node))
      add('warning', 'agent', `Il nodo ${a.node} non invia dati dal ${fmtTime(a.receivedAt)}`, {
        node: a.node,
        id: `node-stale|${a.node}`,
      });
  }
  if (snapshot.outdatedAgents?.length) {
    add(
      'info',
      'agent',
      `Agent da aggiornare su: ${snapshot.outdatedAgents.join(', ')} (riesegui il comando di installazione)`,
    );
  }

  for (const w of snapshot.warnings || []) add('info', 'collector', w);

  const worst = issues.reduce((m, i) => Math.max(m, SEVERITY[i.severity]), 0);
  const status = worst >= SEVERITY.critical ? 'critical' : worst >= SEVERITY.warning ? 'warning' : 'ok';
  return { status, issues };
}

const ageText = (sec) => {
  const h = Math.round(sec / 3600);
  return h < 48 ? `${h} ore fa` : `${Math.round(h / 24)} giorni fa`;
};

/**
 * Backup delle VM/CT: senza job, mai eseguito, oppure più vecchio delle soglie.
 * Le VM/CT ignorate dal pannello (`ignored`) non vengono controllate.
 */
function evaluateBackups(backups, add, t, ignored, now = Date.now() / 1000) {
  if (!backups) return;
  const warnSec = t.guestBackupWarnHours * 3600;
  const critSec = t.guestBackupCritHours * 3600;
  for (const g of backups.guests || []) {
    if (ignored.has(g.vmid)) continue;
    const who = `${g.type} ${g.vmid}${g.name ? ` (${g.name})` : ''}`;
    const where = { node: g.node, target: g.vmid };
    if (g.inJob === false) {
      add('warning', 'backup', `${who} non è in nessun job di backup`, {
        ...where,
        id: `bk-nojob|${g.vmid}`,
      });
      continue;
    }
    if (!backups.complete) continue; // un elenco non letto: il backup potrebbe essere lì
    if (!g.last) {
      add('warning', 'backup', `${who}: nessun backup trovato`, { ...where, id: `bk-none|${g.vmid}` });
      continue;
    }
    const age = now - g.last;
    if (age < warnSec) continue;
    const severity = age >= critSec ? 'critical' : 'warning';
    add(severity, 'backup', `${who}: ultimo backup ${ageText(age)} (${fmtTime(g.last * 1000)})`, {
      ...where,
      id: `bk-old|${g.vmid}`,
    });
  }

  // PBS: avviso se in un datastore non arrivano nuovi backup (i gruppi di VM eliminate restano)
  if (backups.groups && backups.complete) {
    const newest = new Map();
    for (const g of backups.groups) newest.set(g.store, Math.max(newest.get(g.store) || 0, g.last || 0));
    for (const [store, last] of newest) {
      const age = now - last;
      if (!last || age < warnSec) continue;
      const severity = age >= critSec ? 'critical' : 'warning';
      add(
        severity,
        'backup',
        `Datastore ${store}: nessun nuovo backup da ${ageText(age).replace(' fa', '')}`,
        {
          target: store,
          id: `bk-store|${store}`,
        },
      );
    }
  }
  for (const s of backups.errors || [])
    add('info', 'backup', `Impossibile leggere l'elenco dei backup di ${s}: controllo dell'età sospeso`);
}

/** Problemi del RAID hardware / mdadm segnalati dall'agent. */
function evaluateHwRaid(hwraid, add, { skipStale = false } = {}) {
  for (const h of hwraid || []) {
    const where = { node: h.node };
    if (h.stale && !skipStale) {
      add('warning', 'agent', `L'agent RAID sul nodo ${h.node} non invia dati dal ${fmtTime(h.receivedAt)}`, {
        ...where,
        id: `agent-stale|${h.node}`,
      });
    }
    for (const c of h.controllers) {
      if (c.health !== 'ok')
        add(c.health, 'hwraid', `Controller ${c.model} su ${h.node}: ${c.state}`, {
          ...where,
          id: `hw-ctrl|${h.node}|${c.id}|${c.state}`,
        });
      if (c.battery && c.battery.health !== 'ok') {
        add(
          'warning',
          'hwraid',
          `Batteria/cache del controller ${c.model} su ${h.node}: ${c.battery.state}`,
          { ...where, id: `hw-bbu|${h.node}|${c.id}|${c.battery.state}` },
        );
      }
    }
    for (const a of h.arrays) {
      if (a.health === 'ok') continue;
      const kind = a.controller === 'md' ? 'RAID software' : 'RAID hardware';
      add(a.health, 'hwraid', `${kind} ${a.name}${a.level ? ` (${a.level})` : ''} su ${h.node}: ${a.state}`, {
        ...where,
        target: a.name,
        id: `hw-array|${h.node}|${a.key}|${a.rawState}`,
      });
    }
    for (const d of h.drives) {
      if (d.health === 'ok') continue;
      const label = [d.model, d.serial && `S/N ${d.serial}`].filter(Boolean).join(', ');
      add(
        d.health,
        'hwraid',
        `Disco ${d.slot}${label ? ` (${label})` : ''} su ${h.node}: ${d.state}${d.notes ? ` — ${d.notes}` : ''}`,
        {
          ...where,
          target: d.slot,
          id: `hw-drive|${h.node}|${d.controller}|${d.slot}|${d.rawState}|${d.health}`,
        },
      );
    }
    for (const m of h.missingTools) {
      add(
        'warning',
        'agent',
        `Controller ${m.vendor} rilevato su ${h.node} ma manca "${m.tool}": stato RAID non leggibile`,
        { ...where, id: `agent-tool|${h.node}|${m.tool}` },
      );
    }
    for (const e of h.errors) add('info', 'agent', `${h.node}: ${e}`, where);
  }
}
