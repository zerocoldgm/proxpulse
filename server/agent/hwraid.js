import { list, num, record, text } from '../lib/clean.js';

/**
 * Interpreta l'output dei tool RAID inviato dall'agent (storcli/perccli, ssacli, arcconf, /proc/mdstat).
 * Tutta la logica è lato server: aggiornare ProxPulse aggiorna anche l'interpretazione,
 * senza reinstallare gli agent.
 *
 * L'output arriva dall'esterno: ogni campo viene ripulito (text), le righe hanno una lunghezza
 * massima e le espressioni regolari sono lineari, così un report anomalo non rallenta il server.
 */
const MAX_TEXT = 256 * 1024;
const MAX_LINE = 1000;

/** Righe di una sezione di testo, entro i limiti e senza caratteri di controllo. */
const lines = (txt) =>
  String(txt || '')
    .slice(0, MAX_TEXT)
    .split('\n')
    .map((l) => l.slice(0, MAX_LINE).replace(/\p{Cc}/gu, ' '));

/** "chiave: valore" di una riga (null se non lo è). Con `spaced` serve uno spazio prima dei due punti. */
function keyValue(line, { spaced = false } = {}) {
  const i = line.indexOf(':');
  if (i < 1 || (spaced && !/\s/.test(line[i - 1]))) return null;
  const key = line.slice(0, i).trim();
  return key ? [key, line.slice(i + 1).trim()] : null;
}

/** Estrae la temperatura in °C da stringhe tipo "29C", "34 C (93 F)" o "41" (null se non valida). */
export function parseTempC(raw) {
  const m = String(raw || '').match(/(-?\d{1,3})\s*°?\s*C?\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= -10 && n <= 130 ? n : null;
}

const worst = (...hs) =>
  hs.includes('critical')
    ? 'critical'
    : hs.includes('warning')
      ? 'warning'
      : hs.includes('unknown')
        ? 'unknown'
        : 'ok';

function safeJson(txt) {
  if (!txt) return null;
  const i = txt.indexOf('{');
  if (i < 0) return null;
  try {
    return JSON.parse(txt.slice(i));
  } catch {
    return null;
  }
}

/* ---------------- Broadcom / LSI MegaRAID / Dell PERC (storcli / perccli) ---------------- */

const SC_VD = {
  Optl: ['Ottimale', 'ok'],
  Pdgd: ['Parzialmente degradato', 'warning'],
  Dgrd: ['Degradato', 'critical'],
  OfLn: ['Offline', 'critical'],
  Rec: ['In recupero', 'warning'],
  Cac: ['CacheCade', 'ok'],
};
/** Stato noto di una tabella (etichetta, gravità); uno sconosciuto vale "attenzione". */
const known = (table, state) => (Object.hasOwn(table, state) ? table[state] : [state || '?', 'warning']);

const SC_PD = {
  Onln: ['Online', 'ok'],
  UGood: ['Non configurato (buono)', 'ok'],
  GHS: ['Hot spare globale', 'ok'],
  DHS: ['Hot spare dedicato', 'ok'],
  JBOD: ['JBOD', 'ok'],
  Rbld: ['In ricostruzione', 'warning'],
  Cpybck: ['Copyback', 'warning'],
  Sntze: ['Sanitize', 'warning'],
  Frgn: ['Configurazione estranea', 'warning'],
  Offln: ['Offline', 'critical'],
  UBad: ['GUASTO (non configurato)', 'critical'],
  Msng: ['Mancante', 'critical'],
  Failed: ['GUASTO', 'critical'],
};

function parseStorcli(ctrlTxt, pdTxt, res) {
  const ctrlJson = safeJson(ctrlTxt);
  const pdJson = safeJson(pdTxt);
  if (!ctrlJson) {
    if (ctrlTxt) res.errors.push('storcli: output non interpretabile');
    return;
  }
  for (const c of list(ctrlJson.Controllers)) {
    const cs = record(c['Command Status']);
    const rd = record(c['Response Data']);
    const basics = record(rd.Basics);
    if (cs.Status !== 'Success' && !rd.Basics) {
      const why = text(cs.Description) || text(cs.Status);
      if (!/no controller found/i.test(why)) res.errors.push(`storcli: ${why}`);
      continue;
    }
    const id = `c${text(basics.Controller ?? cs.Controller, 10) || 0}`;
    const state = text(record(rd.Status)['Controller Status']) || 'Sconosciuto';
    const bbuRaw = list(rd.BBU_Info)[0] || list(rd.Cachevault_Info)[0] || null;
    const bbuState = text(bbuRaw?.State);
    const battery = bbuRaw
      ? {
          model: text(bbuRaw.Model) || 'BBU',
          state: bbuState || '?',
          health: /optimal|ok/i.test(bbuState) ? 'ok' : 'warning',
        }
      : null;
    const model = text(basics.Model);
    res.controllers.push({
      id,
      tool: 'storcli',
      vendor: /perc/i.test(model) ? 'Dell' : 'Broadcom / LSI',
      model: model || 'MegaRAID',
      serial: text(basics['Serial Number']),
      firmware: text(record(rd.Version)['Firmware Version']),
      state,
      health: /optimal/i.test(state) ? 'ok' : 'warning',
      battery,
    });

    const vdByDg = new Map();
    for (const v of list(rd['VD LIST'])) {
      const [dg, vd] = text(v['DG/VD']).split('/');
      const rawState = text(v.State);
      const [label, health] = known(SC_VD, rawState);
      const arr = {
        controller: id,
        key: `${id}/v${vd}`,
        name: text(v.Name) || `VD ${vd}`,
        level: text(v.TYPE),
        size: text(v.Size),
        state: label,
        rawState,
        health,
      };
      vdByDg.set(dg, arr.name);
      res.arrays.push(arr);
    }
    for (const p of list(rd['PD LIST'])) addStorcliPd(res, id, p, vdByDg);
  }

  // Dettagli per disco: errori, predictive failure, allarme SMART, temperatura, seriale
  for (const c of list(pdJson?.Controllers)) {
    const rd = record(c['Response Data']);
    for (const key of Object.keys(rd)) {
      const m = key.match(/^Drive \/c(\d+)(?:\/e(\d+))?\/s(\d+) - Detailed Information$/);
      if (!m) continue;
      const id = `c${m[1]}`;
      const slot = `${m[2] ?? ''}:${m[3]}`;
      const base = `Drive /c${m[1]}${m[2] !== undefined ? `/e${m[2]}` : ''}/s${m[3]}`;
      let d = res.drives.find((x) => x.controller === id && x.slot === slot);
      if (!d && list(rd[base])[0]) d = addStorcliPd(res, id, list(rd[base])[0], new Map());
      if (!d) continue;
      const detail = record(rd[key]);
      const st = record(detail[`${base} State`]);
      const at = record(detail[`${base} Device attributes`]);
      d.mediaErrors = num(st['Media Error Count']) ?? 0;
      d.otherErrors = num(st['Other Error Count']) ?? 0;
      d.predictiveFailures = num(st['Predictive Failure Count']) ?? 0;
      d.smartAlert = /yes/i.test(text(st['S.M.A.R.T alert flagged by drive']));
      const tempRaw = text(st['Drive Temperature']).split(' ')[0];
      d.tempC = parseTempC(tempRaw);
      d.temperature = d.tempC !== null ? `${d.tempC}°C` : tempRaw;
      d.serial = text(at.SN) || d.serial;
      d.model = text(at['Model Number']) || d.model;
      d.vendor = text(at['Manufacturer Id']);
      applyDriveCounters(d);
    }
  }
}

function addStorcliPd(res, id, p, vdByDg) {
  const rawState = text(p.State);
  const [label, health] = known(SC_PD, rawState);
  const dg = text(p.DG, 10);
  const d = {
    controller: id,
    slot: text(p['EID:Slt'], 20),
    model: text(p.Model),
    serial: '',
    size: text(p.Size),
    type: [text(p.Intf), text(p.Med)].filter(Boolean).join(' '),
    state: label,
    rawState,
    health,
    array: dg && dg !== '-' ? vdByDg.get(dg) || `DG ${dg}` : '',
    mediaErrors: null,
    otherErrors: null,
    predictiveFailures: null,
    smartAlert: false,
    temperature: '',
    tempC: null,
    wearout: null,
  };
  res.drives.push(d);
  return d;
}

function applyDriveCounters(d) {
  const notes = [];
  if (d.smartAlert) notes.push('allarme SMART');
  if (d.predictiveFailures > 0) notes.push(`${d.predictiveFailures} predictive failure`);
  if (d.mediaErrors > 0) notes.push(`${d.mediaErrors} errori media`);
  if (notes.length) {
    d.notes = notes.join(', ');
    if (d.health === 'ok') d.health = 'warning';
  }
}

/* ---------------- HPE Smart Array (ssacli) ---------------- */

function ssaHealthLd(s) {
  if (/^ok$/i.test(s)) return 'ok';
  if (/interim recovery|failed|ready for rebuild|wrong physical/i.test(s)) return 'critical';
  return 'warning';
}
function ssaHealthPd(s) {
  if (/^ok(, spare)?$/i.test(s) || /^ok,/i.test(s)) return 'ok';
  if (/failed/i.test(s)) return 'critical';
  return 'warning';
}

function formatRaidLevel(raw) {
  const v = text(raw, 30);
  if (!v) return '';
  if (/^raid/i.test(v)) return v;
  if (v === '1+0' || v === '1+0 ADM') return 'RAID 10';
  if (/^\d/.test(v)) return `RAID ${v}`;
  return v;
}

const SSA_HEADER = /^(\S.*?) in Slot (\w+)(?:\s*\([^)]*\))?(?:\s*\(sn: ([^)]+)\))?/;

function parseSsacliStatus(statusTxt, ctrls) {
  let cur = null;
  for (const line of lines(statusTxt)) {
    const h = line.match(SSA_HEADER);
    if (h) {
      cur = {
        id: `slot${h[2]}`,
        tool: 'ssacli',
        vendor: 'HPE',
        model: h[1].trim(),
        serial: '',
        firmware: '',
        state: '',
        health: 'ok',
        battery: null,
      };
      ctrls.set(h[2], cur);
      continue;
    }
    if (!cur) continue;
    const kv = /^\s/.test(line) && keyValue(line);
    if (!kv || !kv[1]) continue;
    const [k, v] = kv;
    if (/^controller status$/i.test(k)) {
      cur.state = v;
      cur.health = /^ok$/i.test(v) ? 'ok' : 'warning';
    } else if (/battery|capacitor/i.test(k)) {
      cur.battery = { model: k, state: v, health: /^ok$|charg/i.test(v) ? 'ok' : 'warning' };
    } else if (/^cache status$/i.test(k) && !/^ok$|not configured/i.test(v)) {
      cur.health = worst(cur.health, 'warning');
      cur.state = `${cur.state || 'OK'} · cache ${v}`;
    }
  }
}

/** Interpreta `ssacli ctrl all show config detail`: seriali, modelli, temperature e usura SSD. */
function parseSsacliDetail(detailTxt, ctrls, res) {
  let cur = null;
  let arrayName = '';
  let sectionKind = 'ctrl'; // 'ctrl' | 'ld' | 'pd'
  let curLd = null;
  let curPd = null;

  const flushLd = () => {
    if (!curLd || !cur) return;
    const state = curLd.status || 'OK';
    res.arrays.push({
      controller: cur.id,
      key: `${cur.id}/ld${curLd.num}`,
      name: `LD ${curLd.num}${curLd.array ? ` (${curLd.array})` : ''}`,
      level: formatRaidLevel(curLd.level),
      size: curLd.size || '',
      state,
      rawState: state,
      health: ssaHealthLd(state),
    });
    curLd = null;
  };

  const flushPd = () => {
    if (!curPd || !cur) return;
    const state = curPd.status || '?';
    const d = {
      controller: cur.id,
      slot: curPd.slot,
      model: curPd.model || '',
      serial: curPd.serial || '',
      size: curPd.size || '',
      type: curPd.type || '',
      state,
      rawState: state,
      health: ssaHealthPd(state),
      array: curPd.array === 'Unassigned' ? '' : curPd.array || '',
      mediaErrors: null,
      otherErrors: null,
      predictiveFailures: null,
      smartAlert: /predictive/i.test(state) || curPd.smartAlert,
      temperature: curPd.tempC !== null ? `${curPd.tempC}°C` : '',
      tempC: curPd.tempC,
      wearout: curPd.wearout,
    };
    applyDriveCounters(d);
    res.drives.push(d);
    curPd = null;
  };

  for (const line of lines(detailTxt)) {
    const h = line.match(SSA_HEADER);
    if (h) {
      flushLd();
      flushPd();
      cur = ctrls.get(h[2]);
      if (!cur) {
        cur = {
          id: `slot${h[2]}`,
          tool: 'ssacli',
          vendor: 'HPE',
          model: h[1].trim(),
          serial: '',
          firmware: '',
          state: 'OK',
          health: 'ok',
          battery: null,
        };
        ctrls.set(h[2], cur);
      }
      if (h[3]) cur.serial = h[3].trim();
      arrayName = '';
      sectionKind = 'ctrl';
      continue;
    }
    if (!cur) continue;

    const arr = line.match(/^\s+(Array:\s*\w+|Array \w+|Unassigned|HBA Drives)/);
    if (arr) {
      flushLd();
      flushPd();
      arrayName = arr[1].replace('Array:', 'Array').replace(/\s+/g, ' ').trim();
      sectionKind = 'array';
      continue;
    }
    const ldStart = line.match(/^\s+Logical Drive:\s*(\d+)/i);
    if (ldStart) {
      flushLd();
      flushPd();
      curLd = { num: ldStart[1], array: arrayName, size: '', level: '', status: '' };
      sectionKind = 'ld';
      continue;
    }
    const pdStart = line.match(/^\s+physicaldrive (\S+)\s*$/i);
    if (pdStart) {
      flushLd();
      flushPd();
      curPd = {
        slot: pdStart[1],
        array: arrayName,
        model: '',
        serial: '',
        size: '',
        type: '',
        status: '',
        tempC: null,
        wearout: null,
        smartAlert: false,
      };
      sectionKind = 'pd';
      continue;
    }

    const kv = /^\s/.test(line) && keyValue(line);
    if (!kv || !kv[1]) continue;
    const [k, v] = kv;

    if (sectionKind === 'ctrl') {
      if (/^serial number$/i.test(k) && !cur.serial) cur.serial = v;
      else if (/^firmware version$/i.test(k) && !cur.firmware) cur.firmware = v;
      else if (/^controller status$/i.test(k) && !cur.state) {
        cur.state = v;
        cur.health = /^ok$/i.test(v) ? 'ok' : 'warning';
      } else if (/battery|capacitor/i.test(k) && /status/i.test(k) && !cur.battery) {
        cur.battery = { model: k, state: v, health: /^ok$|charg/i.test(v) ? 'ok' : 'warning' };
      }
    } else if (sectionKind === 'ld' && curLd) {
      if (/^size$/i.test(k)) curLd.size = v;
      else if (/^fault tolerance$/i.test(k)) curLd.level = v;
      else if (/^status$/i.test(k)) curLd.status = v;
    } else if (sectionKind === 'pd' && curPd) {
      if (/^status$/i.test(k)) curPd.status = v;
      else if (/^interface type$/i.test(k)) curPd.type = v;
      else if (/^size$/i.test(k)) curPd.size = v;
      else if (/^model$/i.test(k)) curPd.model = v;
      else if (/^serial number$/i.test(k)) curPd.serial = v;
      else if (/^current temperature/i.test(k)) curPd.tempC = parseTempC(v);
      else if (/^(usage remaining|ssd wear|drive remaining life)/i.test(k)) {
        const pct = num(v.replace('%', ''));
        if (pct !== null && pct >= 0 && pct <= 100) curPd.wearout = Math.round(pct);
      } else if (/^smart status$/i.test(k) && !/^ok$/i.test(v)) curPd.smartAlert = true;
    }
  }
  flushLd();
  flushPd();
}

function parseSsacli(statusTxt, configTxt, detailTxt, res) {
  const ctrls = new Map(); // slot -> controller
  parseSsacliStatus(statusTxt, ctrls);

  if (detailTxt) {
    parseSsacliDetail(detailTxt, ctrls, res);
    res.controllers.push(...ctrls.values());
    return;
  }

  let cur = null;
  let arrayName = '';
  for (const line of lines(configTxt)) {
    const h = line.match(SSA_HEADER);
    if (h) {
      cur = ctrls.get(h[2]);
      if (!cur) {
        cur = {
          id: `slot${h[2]}`,
          tool: 'ssacli',
          vendor: 'HPE',
          model: h[1].trim(),
          serial: '',
          firmware: '',
          state: 'OK',
          health: 'ok',
          battery: null,
        };
        ctrls.set(h[2], cur);
      }
      if (h[3]) cur.serial = h[3].trim();
      arrayName = '';
      continue;
    }
    if (!cur) continue;
    const a = line.match(/^\s+(Array \w+|Unassigned|HBA Drives)/);
    if (a) arrayName = a[1];
    const ld = line.match(/^\s+logicaldrive (\d+) \(([^,]+), ([^,]+), (.+)\)\s*$/);
    if (ld) {
      res.arrays.push({
        controller: cur.id,
        key: `${cur.id}/ld${ld[1]}`,
        name: `LD ${ld[1]}${arrayName ? ` (${arrayName})` : ''}`,
        level: ld[3],
        size: ld[2],
        state: ld[4],
        rawState: ld[4],
        health: ssaHealthLd(ld[4]),
      });
      continue;
    }
    const pd = line.match(/^\s+physicaldrive (\S+) \((.+)\)\s*$/);
    if (pd) {
      const parts = pd[2].split(', ');
      const state = parts.slice(3).join(', ') || '?';
      res.drives.push({
        controller: cur.id,
        slot: pd[1],
        model: '',
        serial: '',
        size: parts[2] || '',
        type: parts[1] || '',
        state,
        rawState: state,
        health: ssaHealthPd(state),
        array: arrayName === 'Unassigned' ? '' : arrayName,
        mediaErrors: null,
        otherErrors: null,
        predictiveFailures: null,
        smartAlert: /predictive/i.test(state),
        temperature: '',
        tempC: null,
        wearout: null,
      });
    }
  }
  res.controllers.push(...ctrls.values());
}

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

function parseArcconf(sections, res) {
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

/* ---------------- Linux software RAID (mdadm, /proc/mdstat) ---------------- */

function parseMdstat(txt, res) {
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

/* ---------------- Controller rilevati ma strumenti mancanti ---------------- */

export const TOOL_HINTS = {
  storcli:
    'Installa StorCLI (Broadcom) o PERCCLI (Dell): scarica il pacchetto .deb dal sito del produttore e installalo con "dpkg -i". Poi attendi 1 minuto.',
  ssacli:
    'Installa ssacli dal repository HPE "MCP" (vedi README, sezione RAID hardware). Poi attendi 1 minuto.',
  arcconf: 'Installa arcconf (Microchip/Adaptec) dal sito del produttore. Poi attendi 1 minuto.',
};

const TOOL_FAMILY = { storcli: /storcli|perccli/, ssacli: /ssacli|hpssacli/, arcconf: /arcconf/ };

function detectControllers(lspci, tools) {
  const detected = [];
  for (const line of lines(lspci)) {
    if (!/RAID bus controller/i.test(line)) continue;
    let tool, vendor;
    if (/megaraid|perc|lsi|broadcom|avago/i.test(line))
      [tool, vendor] = ['storcli', 'Broadcom / LSI / Dell PERC'];
    else if (/smart array|hewlett|hpe/i.test(line)) [tool, vendor] = ['ssacli', 'HPE Smart Array'];
    else if (/adaptec|microsemi|pmc-sierra|microchip/i.test(line))
      [tool, vendor] = ['arcconf', 'Adaptec / Microchip'];
    else continue; // es. Intel RST / AMD RAID: gestiti come mdadm o non supportati
    const description = line.replace(/^\S+\s+RAID bus controller(?: \[\w+\])?:\s*/i, '').trim();
    detected.push({ vendor, tool, description, installed: tools.some((t) => TOOL_FAMILY[tool].test(t)) });
  }
  // un controller per tool basta per il suggerimento
  const seen = new Set();
  return detected.filter((d) => (seen.has(d.tool) ? false : seen.add(d.tool)));
}

/** Estrae lo stato RAID hardware/mdadm dalle sezioni del report (Map nome -> testo). */
export function parseHwRaid(sections) {
  const get = (k) => sections.get(k);
  const tools = text(get('tools'), 200).split(/\s+/).filter(Boolean);
  const res = { controllers: [], arrays: [], drives: [], errors: [] };
  // un tool con un output inatteso non deve far perdere il resto del report
  const parse = (tool, fn) => {
    try {
      fn();
    } catch {
      res.errors.push(`${tool}: output non interpretabile`);
    }
  };
  if (sections.has('storcli_ctrl'))
    parse('storcli', () => parseStorcli(get('storcli_ctrl'), get('storcli_pd'), res));
  if (sections.has('ssacli_status') || sections.has('ssacli_config') || sections.has('ssacli_detail'))
    parse('ssacli', () => parseSsacli(get('ssacli_status'), get('ssacli_config'), get('ssacli_detail'), res));
  parse('arcconf', () => parseArcconf(sections, res));
  if (get('mdstat')) parse('mdadm', () => parseMdstat(get('mdstat'), res));
  const detected = detectControllers(get('lspci'), tools);
  const missingTools = detected.filter((d) => !d.installed).map((d) => ({ ...d, hint: TOOL_HINTS[d.tool] }));
  return { tools, detected, missingTools, ...res };
}

/** Vero se il nodo ha qualcosa da mostrare nella sezione RAID hardware. */
export const hasHwRaid = (hw) =>
  Boolean(hw && (hw.controllers.length || hw.missingTools.length || hw.errors.length));
