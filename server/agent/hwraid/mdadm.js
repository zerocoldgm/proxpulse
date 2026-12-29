import { lines } from './common.js';

/* ---------------- Linux software RAID (mdadm, /proc/mdstat) ---------------- */

export function parseMdstat(txt, res) {
  const rows = lines(txt);
  let any = false;
  for (let i = 0; i < rows.length; i++) {
    const m = rows[i].match(
      /^(md\S+)\s*:\s*(active|inactive)(?:\s*\(([^)]+)\))?\s*(raid\d+|linear|multipath)?\s*(.*)$/,
    );
    if (!m) continue;
    any = true;
    const [, name, activity, ro, level = '', devs] = m;
    const detail = [];
    for (let j = i + 1; j < rows.length && rows[j].trim() && !/^md/.test(rows[j]); j++) detail.push(rows[j]);
    const d = detail.join('\n');
    const status = d.match(/\[(\d+)\/(\d+)\]\s*\[([U_]+)\]/);
    const blocksM = d.match(/\b(\d+) blocks/);
    const prog = d.match(/(recovery|resync|reshape|check)\s*=\s*([\d.]+)%/);
    const degraded = status && status[3].includes('_');
    let health = 'ok';
    let state = 'Attivo';
    if (activity === 'inactive') {
      health = 'critical';
      state = 'Inattivo';
    } else if (degraded) {
      health = 'critical';
      state = `Degradato ${status[1]}/${status[2]} [${status[3]}]`;
    }
    if (prog) state += ` · ${prog[1] === 'recovery' ? 'ricostruzione' : prog[1]} ${prog[2]}%`;
    if (ro) state += ` (${ro})`;
    res.arrays.push({
      controller: 'md',
      key: `md/${name}`,
      name,
      level,
      size: blocksM ? `${(Number(blocksM[1]) / 1024 ** 2).toFixed(1)} GB` : '',
      state,
      rawState: activity,
      health,
    });
    for (const tok of devs.split(/\s+/).filter(Boolean)) {
      const t = tok.match(/^([^[]+)\[(\d+)\](\((\w)\))?/);
      if (!t) continue;
      const flag = t[4];
      res.drives.push({
        controller: 'md',
        slot: t[1],
        model: '',
        serial: '',
        size: '',
        type: '',
        array: name,
        state: flag === 'F' ? 'GUASTO' : flag === 'S' ? 'Spare' : flag === 'W' ? 'Write-mostly' : 'Attivo',
        rawState: flag || 'active',
        health: flag === 'F' ? 'critical' : 'ok',
        mediaErrors: null,
        otherErrors: null,
        predictiveFailures: null,
        smartAlert: false,
        temperature: '',
        tempC: null,
        wearout: null,
      });
    }
  }
  if (any)
    res.controllers.unshift({
      id: 'md',
      tool: 'mdadm',
      vendor: 'Linux',
      model: 'RAID software (mdadm)',
      serial: '',
      firmware: '',
      state: 'Attivo',
      health: 'ok',
      battery: null,
    });
}
