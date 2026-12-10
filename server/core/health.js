// @ts-check
import { isWorse } from '../../shared/severity.js';
import {
  diskProblems,
  fillStatus,
  guestBackupState,
  newestByStore,
  poolProblems,
  storageProblems,
  storeBackupState,
  usedPct,
} from '../../shared/health.js';

// Le regole di stato stanno in shared/health.js (le stesse dell'interfaccia): qui diventano messaggi.

const fmtTime = (iso) =>
  new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });

/** Calcola problemi e stato complessivo di uno snapshot, con le soglie di `thresholds` (vedi config). */
export function evaluate(snapshot, thresholds) {
  const issues = [];
  const add = (severity, category, message, extra = {}) =>
    issues.push({ severity, category, message, ...extra });
  const t = thresholds;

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
    const where = { node: d.node, target: d.devpath };
    for (const p of diskProblems(d, t)) {
      if (p.kind === 'failed') add(p.severity, 'disk', `Disco guasto (SMART FAILED): ${label}`, where);
      else if (p.severity === 'critical')
        add('critical', 'disk', `SSD a fine vita (${d.wearout}% residuo): ${label}`, where);
      else add('warning', 'disk', `SSD molto usurato (${d.wearout}% residuo): ${label}`, where);
    }
  }

  for (const p of snapshot.pools) {
    const where = { node: p.node, target: p.name };
    for (const problem of poolProblems(p)) {
      const b = problem.device;
      if (problem.kind === 'health') {
        const state = p.health === 'DEGRADED' ? 'DEGRADATO: ridondanza persa' : `in stato ${p.health}`;
        add(problem.severity, 'raid', `Pool ZFS ${p.name} ${state}`, where);
      } else if (problem.kind === 'device') {
        add(
          problem.severity,
          'raid',
          `Disco ${b.name} nel pool ${p.name}: ${b.state}${b.msg ? ` (${b.msg})` : ''}`,
          { ...where, id: `zfs|${p.node}|${p.name}|${b.name}|${b.state}` },
        );
      } else if (problem.kind === 'io') {
        add(
          problem.severity,
          'raid',
          `Errori I/O sul disco ${b.name} nel pool ${p.name} (read ${b.read}, write ${b.write}, cksum ${b.cksum})`,
          { ...where, id: `zfs-err|${p.node}|${p.name}|${b.name}` },
        );
      } else add(problem.severity, 'raid', `Pool ${p.name}: ${p.errors}`, where);
    }
    const cap = usedPct(p.alloc, p.size);
    const fill = fillStatus(cap, t);
    if (fill !== 'ok') add(fill, 'storage', `Pool ${p.name} pieno al ${cap.toFixed(0)}%`, where);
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
    for (const p of storageProblems(s, t)) {
      if (p.kind === 'error') add(p.severity, 'storage', `Datastore ${s.name}: ${s.error}`, where);
      else if (p.kind === 'inactive')
        add(p.severity, 'storage', `Storage ${s.name} non attivo su ${s.node}`, where);
      else add(p.severity, 'storage', `Storage ${s.name} pieno al ${p.pct.toFixed(0)}%`, where);
    }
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

  const worst = issues.reduce((w, i) => (isWorse(i.severity, w) ? i.severity : w), 'ok');
  const status = worst === 'critical' || worst === 'warning' ? worst : 'ok';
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
  const context = { complete: Boolean(backups.complete), thresholds: t, now };
  for (const g of backups.guests || []) {
    const state = guestBackupState(g, { ...context, ignored: ignored.has(g.vmid) });
    const who = `${g.type} ${g.vmid}${g.name ? ` (${g.name})` : ''}`;
    const where = { node: g.node, target: g.vmid };
    if (state.kind === 'nojob')
      add(state.status, 'backup', `${who} non è in nessun job di backup`, {
        ...where,
        id: `bk-nojob|${g.vmid}`,
      });
    else if (state.kind === 'none')
      add(state.status, 'backup', `${who}: nessun backup trovato`, { ...where, id: `bk-none|${g.vmid}` });
    else if (state.kind === 'old')
      add(state.status, 'backup', `${who}: ultimo backup ${ageText(state.age)} (${fmtTime(g.last * 1000)})`, {
        ...where,
        id: `bk-old|${g.vmid}`,
      });
    // ignored, unverified (elenco non letto: il backup potrebbe essere lì) e ok: nessun problema
  }

  // PBS: avviso se in un datastore non arrivano nuovi backup (i gruppi di VM eliminate restano)
  if (backups.groups) {
    for (const [store, last] of newestByStore(backups.groups)) {
      const state = storeBackupState(last, context);
      if (state.kind !== 'old') continue;
      add(
        state.status,
        'backup',
        `Datastore ${store}: nessun nuovo backup da ${ageText(state.age).replace(' fa', '')}`,
        { target: store, id: `bk-store|${store}` },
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
