/**
 * Interpreta l'output dei tool RAID inviato dall'agent (storcli/perccli, ssacli, arcconf, /proc/mdstat).
 * Tutta la logica è lato server: aggiornare ProxPulse aggiorna anche l'interpretazione,
 * senza reinstallare gli agent.
 */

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
  for (const c of ctrlJson.Controllers || []) {
    const cs = c['Command Status'] || {};
    const rd = c['Response Data'] || {};
    if (cs.Status !== 'Success' && !rd.Basics) {
      if (!/no controller found/i.test(cs.Description || ''))
        res.errors.push(`storcli: ${cs.Description || cs.Status}`);
      continue;
    }
    const idx = rd.Basics?.Controller ?? cs.Controller ?? 0;
    const id = `c${idx}`;
    const state = rd.Status?.['Controller Status'] || 'Sconosciuto';
    const bbuRaw = rd.BBU_Info?.[0] || rd.Cachevault_Info?.[0] || null;
    const battery = bbuRaw
      ? {
          model: bbuRaw.Model || 'BBU',
          state: bbuRaw.State || '?',
          health: /optimal|ok/i.test(bbuRaw.State || '') ? 'ok' : 'warning',
        }
      : null;
    res.controllers.push({
      id,
      tool: 'storcli',
      vendor: /perc/i.test(rd.Basics?.Model || '') ? 'Dell' : 'Broadcom / LSI',
      model: rd.Basics?.Model || 'MegaRAID',
      serial: (rd.Basics?.['Serial Number'] || '').trim(),
      firmware: rd.Version?.['Firmware Version'] || '',
      state,
      health: /optimal/i.test(state) ? 'ok' : 'warning',
      battery,
    });

    const vdByDg = {};
    for (const v of rd['VD LIST'] || []) {
      const [dg, vd] = String(v['DG/VD'] || '').split('/');
      const [label, health] = SC_VD[v.State] || [v.State, 'warning'];
      const arr = {
        controller: id,
        key: `${id}/v${vd}`,
        name: v.Name?.trim() || `VD ${vd}`,
        level: v.TYPE || '',
        size: v.Size || '',
        state: label,
        rawState: v.State,
        health,
      };
      vdByDg[dg] = arr.name;
      res.arrays.push(arr);
    }
    for (const p of rd['PD LIST'] || []) addStorcliPd(res, id, p, vdByDg);
  }

  // Dettagli per disco: errori, predictive failure, allarme SMART, seriale
  for (const c of pdJson?.Controllers || []) {
    const rd = c['Response Data'] || {};
    for (const key of Object.keys(rd)) {
      const m = key.match(/^Drive \/c(\d+)(?:\/e(\d+))?\/s(\d+) - Detailed Information$/);
      if (!m) continue;
      const id = `c${m[1]}`;
      const slot = `${m[2] ?? ''}:${m[3]}`;
      const base = `Drive /c${m[1]}${m[2] !== undefined ? `/e${m[2]}` : ''}/s${m[3]}`;
      let d = res.drives.find((x) => x.controller === id && x.slot === slot);
      if (!d && Array.isArray(rd[base]) && rd[base][0]) d = addStorcliPd(res, id, rd[base][0], {});
      if (!d) continue;
      const st = rd[key][`${base} State`] || {};
      const at = rd[key][`${base} Device attributes`] || {};
      d.mediaErrors = Number(st['Media Error Count'] ?? 0);
      d.otherErrors = Number(st['Other Error Count'] ?? 0);
      d.predictiveFailures = Number(st['Predictive Failure Count'] ?? 0);
      d.smartAlert = /yes/i.test(st['S.M.A.R.T alert flagged by drive'] || '');
      d.temperature = (st['Drive Temperature'] || '').trim().split(' ')[0] || '';
      d.serial = (at.SN || d.serial || '').trim();
      d.model = (at['Model Number'] || d.model || '').trim();
      d.vendor = (at['Manufacturer Id'] || '').trim();
      applyDriveCounters(d);
    }
  }
}

function addStorcliPd(res, id, p, vdByDg) {
  const [label, health] = SC_PD[p.State] || [p.State, 'warning'];
  const d = {
    controller: id,
    slot: p['EID:Slt'] || '',
    model: (p.Model || '').trim(),
    serial: '',
    size: p.Size || '',
    type: [p.Intf, p.Med].filter(Boolean).join(' '),
    state: label,
    rawState: p.State,
    health,
    array: p.DG !== undefined && p.DG !== '-' ? vdByDg[String(p.DG)] || `DG ${p.DG}` : '',
    mediaErrors: null,
    otherErrors: null,
    predictiveFailures: null,
    smartAlert: false,
    temperature: '',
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

function parseSsacli(statusTxt = '', configTxt = '', res) {
  const ctrls = new Map(); // slot -> controller
  const header = /^(\S.*?) in Slot (\w+)(?:\s*\([^)]*\))?(?:\s*\(sn: ([^)]+)\))?/;
  let cur = null;
  for (const line of statusTxt.split('\n')) {
    const h = line.match(header);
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
    const kv = line.match(/^\s+(.+?):\s*(.+)$/);
    if (!kv) continue;
    const [, k, v] = kv;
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
  cur = null;
  let arrayName = '';
  for (const line of configTxt.split('\n')) {
    const h = line.match(header);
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
      });
    }
  }
  res.controllers.push(...ctrls.values());
}

/* ---------------- Adaptec / Microchip (arcconf) ---------------- */

function blocks(txt, startRe) {
  const lines = txt.split('\n');
  const out = [];
  let cur = null;
  for (const l of lines) {
    if (startRe.test(l)) {
      cur = { title: l.trim(), kv: {} };
      out.push(cur);
      continue;
    }
    if (/^-{10,}/.test(l.trim())) {
      // le sezioni sono separate da righe di trattini: un blocco "Device #" finisce al titolo di sezione successivo
      continue;
    }
    const m = l.match(/^\s*([^:]+?)\s+:\s*(.*)$/);
    if (cur && m) cur.kv[m[1].trim().toLowerCase()] = m[2].trim();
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

function parseArcconf(sections, res) {
  for (const [name, txt] of sections) {
    const n = name.match(/^arcconf_(\d+)$/)?.[1];
    if (!n || !txt) continue;
    const id = `arc${n}`;
    const ctrlInfo = {};
    for (const l of txt.split(/Logical (?:device|Device) information/)[0].split('\n')) {
      const m = l.match(/^\s*([^:]+?)\s+:\s*(.*)$/);
      if (m) ctrlInfo[m[1].trim().toLowerCase()] = m[2].trim();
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
    for (const b of blocks(txt, /^\s*Logical Device number \d+/i)) {
      const st = b.kv['status of logical device'];
      if (!st) continue;
      const num = b.title.match(/\d+/)[0];
      res.arrays.push({
        controller: id,
        key: `${id}/ld${num}`,
        name: b.kv['logical device name'] || `LD ${num}`,
        level: b.kv['raid level'] ? `RAID ${b.kv['raid level']}` : '',
        size: b.kv['size'] || '',
        state: st,
        rawState: st,
        health: arcHealthLd(st),
      });
    }
    for (const b of blocks(txt, /^\s*Device #\d+/)) {
      const st = b.kv['state'];
      if (!st || !(b.kv['model'] || b.kv['serial number'])) continue;
      const smart = /yes/i.test(b.kv['s.m.a.r.t.'] || '') || Number(b.kv['s.m.a.r.t. warnings'] || 0) > 0;
      const d = {
        controller: id,
        slot: (b.kv['reported location'] || b.title)
          .replace(/\(.*\)$/, '')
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
        temperature: b.kv['current temperature'] || '',
      };
      applyDriveCounters(d);
      res.drives.push(d);
    }
  }
}

/* ---------------- Linux software RAID (mdadm, /proc/mdstat) ---------------- */

function parseMdstat(txt = '', res) {
  const lines = txt.split('\n');
  let any = false;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(
      /^(md\S+)\s*:\s*(active|inactive)(?:\s*\(([^)]+)\))?\s*(raid\d+|linear|multipath)?\s*(.*)$/,
    );
    if (!m) continue;
    any = true;
    const [, name, activity, ro, level = '', devs] = m;
    const detail = [];
    for (let j = i + 1; j < lines.length && lines[j].trim() && !/^md/.test(lines[j]); j++)
      detail.push(lines[j]);
    const d = detail.join('\n');
    const status = d.match(/\[(\d+)\/(\d+)\]\s*\[([U_]+)\]/);
    const blocksM = d.match(/(\d+) blocks/);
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

function detectControllers(lspci = '', tools = []) {
  const detected = [];
  for (const line of lspci.split('\n')) {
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
  const tools = (get('tools') || '').split(/\s+/).filter(Boolean);
  const res = { controllers: [], arrays: [], drives: [], errors: [] };
  if (sections.has('storcli_ctrl')) parseStorcli(get('storcli_ctrl'), get('storcli_pd'), res);
  if (sections.has('ssacli_status') || sections.has('ssacli_config'))
    parseSsacli(get('ssacli_status'), get('ssacli_config'), res);
  parseArcconf(sections, res);
  if (get('mdstat')) parseMdstat(get('mdstat'), res);
  const detected = detectControllers(get('lspci'), tools);
  const missingTools = detected.filter((d) => !d.installed).map((d) => ({ ...d, hint: TOOL_HINTS[d.tool] }));
  return { tools, detected, missingTools, ...res };
}

/** Vero se il nodo ha qualcosa da mostrare nella sezione RAID hardware. */
export const hasHwRaid = (hw) =>
  Boolean(hw && (hw.controllers.length || hw.missingTools.length || hw.errors.length));
