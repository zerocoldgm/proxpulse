// @ts-check

/** Stato nodi, quorum cluster, servizi Proxmox, OOM-killer, riavvio kernel ed EOL. */
export function evaluateNodes(snapshot, _t, add) {
  for (const n of snapshot.nodes || []) {
    if (!n.online) add('critical', 'node', `Nodo ${n.name} offline`, { node: n.name });
  }
  if (snapshot.cluster && snapshot.cluster.quorate === false) {
    add('critical', 'cluster', `Il cluster ${snapshot.cluster.name} ha perso il quorum`);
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
}
