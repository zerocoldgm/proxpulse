import { num, text } from '../../lib/clean.js';
import { applyDriveCounters, keyValue, lines, parseTempC, worst } from './common.js';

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

export function parseSsacli(statusTxt, configTxt, detailTxt, res) {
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
