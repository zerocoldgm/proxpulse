// @ts-check
import { hwDriveProblems } from '../../../shared/health.js';
import { fmtTime } from './format.js';

/** Problemi del RAID hardware / mdadm segnalati dall'agent. */
export function evaluateHwRaid(hwraid, add, t, { skipStale = false } = {}) {
  for (const h of hwraid || []) {
    const where = { node: h.node };
    if (h.stale && !skipStale) {
      add('warning', 'agent', `L'agent RAID sul nodo ${h.node} non invia dati dal ${fmtTime(h.receivedAt)}`, {
        ...where,
        id: `agent-stale|${h.node}`,
      });
    }
    for (const c of h.controllers || []) {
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
    for (const a of h.arrays || []) {
      if (a.health === 'ok') continue;
      const kind = a.controller === 'md' ? 'RAID software' : 'RAID hardware';
      add(a.health, 'hwraid', `${kind} ${a.name}${a.level ? ` (${a.level})` : ''} su ${h.node}: ${a.state}`, {
        ...where,
        target: a.name,
        id: `hw-array|${h.node}|${a.key}|${a.rawState}`,
      });
    }
    for (const d of h.drives || []) {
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
    for (const m of h.missingTools || []) {
      add(
        'warning',
        'agent',
        `Controller ${m.vendor} rilevato su ${h.node} ma manca "${m.tool}": stato RAID non leggibile`,
        { ...where, id: `agent-tool|${h.node}|${m.tool}` },
      );
    }
    for (const e of h.errors || []) add('info', 'agent', `${h.node}: ${e}`, where);
  }
}

/** Regola completa: RAID hardware + stato agent sui nodi + avvisi del collector. */
export function evaluateHwRaidAndAgents(snapshot, t, add) {
  evaluateHwRaid(snapshot.hwraid, add, t, { skipStale: snapshot.mode === 'agent' });

  const offlineNodes = new Set((snapshot.nodes || []).filter((n) => !n.online).map((n) => n.name));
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
}
