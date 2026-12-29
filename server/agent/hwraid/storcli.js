import { list, num, record, text } from '../../lib/clean.js';
import { applyDriveCounters, known, parseTempC, safeJson } from './common.js';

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

export function parseStorcli(ctrlTxt, pdTxt, res) {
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
