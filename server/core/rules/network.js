// @ts-check

/** UPS locali, bond di rete degradati, schede a 100 Mbps e sincronizzazione orologio NTP. */
export function evaluateNetwork(snapshot, _t, add) {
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
}
