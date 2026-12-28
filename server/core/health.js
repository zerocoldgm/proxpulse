// @ts-check
import { isWorse } from '../../shared/severity.js';
import {
  certProblems,
  diskProblems,
  fillStatus,
  guestBackupState,
  hwDriveProblems,
  newestByStore,
  poolProblems,
  storageProblems,
  storeBackupState,
  usedPct,
} from '../../shared/health.js';

// Le regole di stato stanno in shared/health.js (le stesse dell'interfaccia): qui diventano messaggi.

const fmtTime = (iso) =>
  new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });

/** Descrizione leggibile dei contatori SMART pre-guasto di un disco. */
function smartErrorsText(d) {
  const parts = [];
  if (d.reallocated > 0) parts.push(`${d.reallocated} settori riallocati`);
  if (d.pending > 0) parts.push(`${d.pending} settori pendenti`);
  if (d.uncorrectable > 0) parts.push(`${d.uncorrectable} settori non correggibili`);
  if (d.mediaErrors > 0) parts.push(`${d.mediaErrors} errori media NVMe`);
  return parts.join(', ');
}

/** Calcola problemi e stato complessivo di uno snapshot, con le soglie di `thresholds` (vedi config). */
export function evaluate(snapshot, thresholds) {
  const issues = [];
  const add = (severity, category, message, extra = {}) =>
    issues.push({ severity, category, message, ...extra });
  const t = thresholds;
  const essential = snapshot.profile === 'essential';

  if (snapshot.awaitingAgent) {
    add('info', 'agent', snapshot.error);
    return { status: 'pending', issues };
  }
  if (!snapshot.reachable) {
    const what = snapshot.mode === 'agent' ? 'Server offline' : 'Server non raggiungibile';
    add('offline', 'server', `${what}: ${snapshot.error}`, { id: 'offline' });
    // in modalità agent l'avviso "agent non risponde" è già compreso in "server offline"
    evaluateHwRaid(snapshot.hwraid, add, t, { skipStale: snapshot.mode === 'agent' });
    return { status: 'offline', issues };
  }

  for (const n of snapshot.nodes) {
    if (!n.online) add('critical', 'node', `Nodo ${n.name} offline`, { node: n.name });
  }
  if (snapshot.cluster && snapshot.cluster.quorate === false) {
    add('critical', 'cluster', `Il cluster ${snapshot.cluster.name} ha perso il quorum`);
  }

  for (const c of snapshot.certs || []) {
    const where = { node: c.node, target: c.filename };
    for (const p of certProblems(c, t)) {
      if (p.kind === 'expired') {
        const agoDays = Math.max(0, Math.abs(p.daysLeft));
        add(
          'critical',
          'cert',
          `Certificato TLS su ${c.node} SCADUTO${agoDays > 0 ? ` da ${agoDays} ${agoDays === 1 ? 'giorno' : 'giorni'}` : ''} (${c.filename})`,
          { ...where, id: `tls-cert|${c.node}` },
        );
      } else {
        const left = Math.max(0, p.daysLeft);
        add(
          p.severity,
          'cert',
          `Certificato TLS su ${c.node} in scadenza tra ${left} ${left === 1 ? 'giorno' : 'giorni'} (${c.filename})`,
          { ...where, id: `tls-cert|${c.node}` },
        );
      }
    }
  }

  for (const u of snapshot.ups || []) {
    const where = { node: u.node, target: u.model || 'UPS' };
    if (u.onBattery) {
      add(
        'critical',
        'ups',
        `UPS ${u.model || ''} su ${u.node} in modalità BATTERIA (corrente assente${
          typeof u.chargePct === 'number' ? `, carica ${u.chargePct}%` : ''
        }${typeof u.runtimeMin === 'number' ? `, ~${u.runtimeMin} min residui` : ''})`.replace(/\s+/g, ' '),
        { ...where, id: `ups|${u.node}` },
      );
    } else if (u.lowBattery || (typeof u.chargePct === 'number' && u.chargePct <= 25)) {
      add('critical', 'ups', `Batteria UPS scarica su ${u.node} (${u.chargePct ?? '?'}%)`, {
        ...where,
        id: `ups|${u.node}`,
      });
    } else if (typeof u.loadPct === 'number' && u.loadPct >= 85) {
      add('warning', 'ups', `Carico UPS elevato su ${u.node} (${u.loadPct}%)`, {
        ...where,
        id: `ups|${u.node}`,
      });
    }
  }

  for (const net of snapshot.network || []) {
    for (const b of net.bonds || []) {
      if (b.up < b.total) {
        const downInfo = b.downSlaves?.length ? ` (${b.downSlaves.join(', ')} scollegati)` : '';
        add(
          b.up === 0 ? 'critical' : 'warning',
          'network',
          `Bond di rete ${b.name} su ${net.node} degradato: ${b.up}/${b.total} link attivi${downInfo}`,
          { node: net.node, target: b.name, id: `bond|${net.node}|${b.name}` },
        );
      }
    }
    for (const nic of net.nics || []) {
      if (nic.state === 'up' && nic.speedMbps === 100) {
        add(
          'warning',
          'network',
          `Scheda di rete ${nic.name} su ${net.node} negoziata a soli 100 Mbps (controlla cavo o switch)`,
          { node: net.node, target: nic.name, id: `nic-speed|${net.node}|${nic.name}` },
        );
      }
    }
  }

  for (const x of snapshot.ntp || []) {
    if (x.synced === false) {
      add(
        'warning',
        'network',
        `Orologio NTP non sincronizzato su ${x.node} (${x.source || 'ntp'}): rischio errori 2FA, TLS e quorum`,
        { node: x.node, id: `ntp|${x.node}` },
      );
    }
  }

  for (const tPool of snapshot.lvmThin || []) {
    const label = `${tPool.vg}/${tPool.lv}`;
    if (typeof tPool.metaPct === 'number') {
      if (tPool.metaPct >= 92) {
        add(
          'critical',
          'storage',
          `Metadata LVM-Thin ${label} su ${tPool.node} al ${tPool.metaPct}%: rischio blocco immediato delle VM!`,
          { node: tPool.node, target: label, id: `lvm-meta|${tPool.node}|${label}` },
        );
      } else if (tPool.metaPct >= 80) {
        add(
          'warning',
          'storage',
          `Metadata LVM-Thin ${label} su ${tPool.node} al ${tPool.metaPct}%: espandi il pool prima del blocco VM`,
          { node: tPool.node, target: label, id: `lvm-meta|${tPool.node}|${label}` },
        );
      }
    }
  }

  for (const svc of snapshot.services || []) {
    if (svc.state === 'failed' || svc.state === 'inactive') {
      add(
        'critical',
        'node',
        `Servizio critico Proxmox "${svc.name}" fermo su ${svc.node} (stato: ${svc.state})`,
        { node: svc.node, target: svc.name, id: `svc|${svc.node}|${svc.name}` },
      );
    }
  }

  for (const oom of snapshot.oomEvents || []) {
    add(
      'critical',
      'node',
      `OOM-Killer Linux attivato su ${oom.node} (+${oom.delta} ${oom.delta === 1 ? 'processo/VM terminato' : 'processi/VM terminati'} per RAM esaurita)`,
      { node: oom.node, id: `oom|${oom.node}` },
    );
  }

  for (const sys of snapshot.nodeSystems || []) {
    if (sys.rebootRequired) {
      add(
        'info',
        'updates',
        `Riavvio consigliato su ${sys.node}: nuovo kernel installato (${sys.kernelLatest}) rispetto a quello in uso (${sys.kernel})`,
        { node: sys.node, id: `reboot|${sys.node}` },
      );
    }
  }

  if (snapshot.eol?.eol) {
    add('info', 'updates', snapshot.eol.note, { id: 'proxmox-eol' });
  }

  for (const d of snapshot.disks) {
    const label = `${d.devpath} (${[d.vendor, d.model].filter(Boolean).join(' ') || 'disco'}${d.serial ? `, S/N ${d.serial}` : ''})`;
    const where = { node: d.node, target: d.devpath };
    for (const p of diskProblems(d, t)) {
      if (p.kind === 'failed') add(p.severity, 'disk', `Disco guasto (SMART FAILED): ${label}`, where);
      else if (p.kind === 'worn') {
        if (p.severity === 'critical')
          add('critical', 'disk', `SSD a fine vita (${d.wearout}% residuo): ${label}`, where);
        else add('warning', 'disk', `SSD molto usurato (${d.wearout}% residuo): ${label}`, where);
      } else if (p.kind === 'hot') {
        const prefix = p.severity === 'critical' ? 'Temperatura disco critica' : 'Temperatura disco alta';
        add(p.severity, 'disk', `${prefix} (${p.temp}°C): ${label}`, {
          ...where,
          id: `disk-temp|${d.node}|${d.devpath}`,
        });
      } else if (p.kind === 'smart_errors') {
        add('warning', 'disk', `Errori SMART pre-guasto (${smartErrorsText(d)}): ${label}`, {
          ...where,
          id: `disk-smart|${d.node}|${d.devpath}`,
        });
      }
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
      } else if (problem.kind === 'resilver') {
        add('warning', 'raid', `Pool ZFS ${p.name}: ricostruzione (resilver) in corso`, {
          ...where,
          id: `zfs-resilver|${p.node}|${p.name}`,
        });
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

  if (!essential) {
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
        add(
          'warning',
          'storage',
          `${f.label} si riempirà in circa ${f.daysToFull} giorni (al ritmo attuale)`,
          {
            node: f.node,
            target: f.name,
            id: `forecast|${f.key}`,
          },
        );
    }
  }

  evaluateHwRaid(snapshot.hwraid, add, t, { skipStale: snapshot.mode === 'agent' });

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
      `Agent da aggiornare su: ${snapshot.outdatedAgents.join(', ')} (vedi la pagina Agent)`,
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
function evaluateHwRaid(hwraid, add, t, { skipStale = false } = {}) {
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
      const label = [d.model, d.serial && `S/N ${d.serial}`].filter(Boolean).join(', ');
      if (d.health !== 'ok') {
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
      // temperatura e usura SSD sui dischi del controller RAID (non mdadm, già controllati nei dischi Proxmox)
      if (d.controller !== 'md') {
        for (const p of hwDriveProblems(d, t)) {
          if (p.kind === 'hot') {
            const prefix = p.severity === 'critical' ? 'Temperatura disco critica' : 'Temperatura disco alta';
            add(
              p.severity,
              'hwraid',
              `${prefix} (${p.temp}°C) su ${h.node}: disco ${d.slot}${label ? ` (${label})` : ''}`,
              { ...where, target: d.slot, id: `hw-temp|${h.node}|${d.controller}|${d.slot}` },
            );
          } else if (p.kind === 'worn') {
            const prefix = p.severity === 'critical' ? 'SSD a fine vita' : 'SSD molto usurato';
            add(
              p.severity,
              'hwraid',
              `${prefix} (${d.wearout}% residuo) su ${h.node}: disco ${d.slot}${label ? ` (${label})` : ''}`,
              { ...where, target: d.slot, id: `hw-wear|${h.node}|${d.controller}|${d.slot}` },
            );
          }
        }
      }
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
