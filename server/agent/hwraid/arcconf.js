import { applyDriveCounters, keyValue, lines, parseTempC } from './common.js';

/* ---------------- Adaptec / Microchip (arcconf) ---------------- */

function blocks(rows, startRe) {
  const out = [];
  let cur = null;
  for (const l of rows) {
    if (startRe.test(l)) {
      cur = { title: l.trim(), kv: Object.create(null) };
      out.push(cur);
      continue;
    }
    if (/^-{10,}/.test(l.trim())) {
      // le sezioni sono separate da righe di trattini: un blocco "Device #" finisce al titolo di sezione successivo
      continue;
    }
    const kv = cur && keyValue(l, { spaced: true });
    if (kv) cur.kv[kv[0].toLowerCase()] = kv[1];
  }
  return out;
}

function arcHealthLd(s) {
  if (/optimal/i.test(s)) return 'ok';
  if (/degraded|failed|offline|impacted/i.test(s)) return 'critical';
  return 'warning';
}

function arcHealthPd(s) {
  if (/^(online|optimal|hot spare|ready|raw)/i.test(s)) return 'ok';
  if (/fail|offline|missing|dead/i.test(s)) return 'critical';
  return 'warning';
}

/** "Enclosure 0, Slot 1(Connector 0)" senza la nota finale tra parentesi. */
const withoutNote = (s) => (s.endsWith(')') && s.includes('(') ? s.slice(0, s.indexOf('(')) : s);

export function parseArcconf(sections, res) {
  for (const [name, txt] of sections) {
    const n = name.match(/^arcconf_(\d+)$/)?.[1];
    if (!n || !txt) continue;
    const id = `arc${n}`;
    const rows = lines(txt);
    const ctrlInfo = Object.create(null);
    for (const l of rows) {
      if (/Logical device information/i.test(l)) break;
      const kv = keyValue(l, { spaced: true });
      if (kv) ctrlInfo[kv[0].toLowerCase()] = kv[1];
    }
    const state = ctrlInfo['controller status'] || '?';
    res.controllers.push({
      id,
      tool: 'arcconf',
      vendor: 'Adaptec / Microchip',
      model: ctrlInfo['controller model'] || 'Adaptec RAID',
      serial: ctrlInfo['controller serial number'] || '',
      firmware: ctrlInfo['firmware'] || '',
      state,
      health: /optimal|okay|^ok$/i.test(state) ? 'ok' : 'warning',
      battery: null,
    });
    for (const b of blocks(rows, /^\s*Logical Device number \d+/i)) {
      const st = b.kv['status of logical device'];
      if (!st) continue;
      const numLd = b.title.match(/\d+/)[0];
      res.arrays.push({
        controller: id,
        key: `${id}/ld${numLd}`,
        name: b.kv['logical device name'] || `LD ${numLd}`,
        level: b.kv['raid level'] ? `RAID ${b.kv['raid level']}` : '',
        size: b.kv['size'] || '',
        state: st,
        rawState: st,
        health: arcHealthLd(st),
      });
    }
    for (const b of blocks(rows, /^\s*Device #\d+/)) {
      const st = b.kv['state'];
      if (!st || !(b.kv['model'] || b.kv['serial number'])) continue;
      const smart = /yes/i.test(b.kv['s.m.a.r.t.'] || '') || Number(b.kv['s.m.a.r.t. warnings'] || 0) > 0;
      const rawTemp = b.kv['current temperature'] || '';
      const tempC = parseTempC(rawTemp);
      const d = {
        controller: id,
        slot: withoutNote(b.kv['reported location'] || b.title)
          .replace('Enclosure ', 'E')
          .replace(', Slot ', ':S'),
        model: [b.kv['vendor'], b.kv['model']].filter(Boolean).join(' ').trim(),
        serial: b.kv['serial number'] || '',
        size: b.kv['total size'] || b.kv['size'] || '',
        type: b.kv['transfer speed']?.split(' ')[0] || '',
        state: st,
        rawState: st,
        health: arcHealthPd(st),
        array: '',
        mediaErrors: null,
        otherErrors: null,
        predictiveFailures: null,
        smartAlert: smart,
        temperature: tempC !== null ? `${tempC}°C` : rawTemp,
        tempC,
        wearout: null,
      };
      applyDriveCounters(d);
      res.drives.push(d);
    }
  }
}
