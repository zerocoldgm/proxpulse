import { fullName } from '../../shared/servers.js';

/** Testo mostrato nel terminale del nodo dopo l'invio (installazione e `proxpulse-agent test`). */
export function describeReport(server, r, { enrolled = false } = {}) {
  const lines = [`✓ Collegato a ProxPulse: nodo "${r.node}" → "${fullName(server)}"`];
  if (enrolled) lines.push(`  Server registrato automaticamente nella sede "${server.site || server.name}"`);
  if (r.product) {
    const count = (p) => (Array.isArray(r.api?.[p]?.data) ? r.api[p].data.length : 0);
    const n = encodeURIComponent(r.node);
    const base = r.product === 'pbs' ? '/nodes/localhost' : `/nodes/${n}`;
    lines.push(`  ${r.system || (r.product === 'pbs' ? 'Proxmox Backup Server' : 'Proxmox VE')}`);
    lines.push(`  Dischi: ${count(`${base}/disks/list`)} · Pool ZFS: ${count(`${base}/disks/zfs`)}`);
    const failed = Object.entries(r.api || {}).filter(([, v]) => v.error);
    if (failed.length)
      lines.push(`  ⚠ ${failed.length} dati non leggibili (es. ${failed[0][0]}: ${failed[0][1].error})`);
  } else {
    lines.push('  ⚠ Proxmox VE / Backup Server non rilevato su questo host: invio solo lo stato RAID.');
  }
  const hw = r.hw;
  for (const c of hw.controllers)
    lines.push(`  Controller: ${c.model}${c.serial ? ` (S/N ${c.serial})` : ''} — ${c.state || 'OK'}`);
  if (hw.arrays.length) {
    const bad = hw.arrays.filter((a) => a.health !== 'ok').length;
    lines.push(`  Array RAID: ${hw.arrays.length}${bad ? ` (${bad} con problemi!)` : ', tutti OK'}`);
  }
  for (const m of hw.missingTools) {
    lines.push(
      '',
      `⚠ Rilevato controller ${m.vendor} (${m.description}) ma manca lo strumento "${m.tool}".`,
      `  ${m.hint}`,
    );
  }
  for (const e of hw.errors) lines.push(`⚠ ${e}`);
  return `${lines.join('\n')}\n`;
}
