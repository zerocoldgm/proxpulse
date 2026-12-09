import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHwRaid } from './hwraid.js';
import { splitSections } from './sections.js';
import * as fx from '../fixtures/hwraid.js';

const parseReport = (text) => ({ node: /hostname=(\S+)/.exec(text)[1], ...parseHwRaid(splitSections(text)) });

test('storcli/perccli: VD degradato, disco in ricostruzione, predictive failure', () => {
  const r = parseReport(
    fx.report({
      host: 'pve02',
      sections: { storcli_ctrl: fx.storcliCtrl, storcli_pd: fx.storcliPd, tools: 'perccli64' },
    }),
  );
  assert.equal(r.node, 'pve02');
  assert.equal(r.controllers[0].model, 'PERC H730P Mini');
  assert.equal(r.controllers[0].vendor, 'Dell');
  assert.equal(r.controllers[0].battery.health, 'ok');
  assert.deepEqual(
    r.arrays.map((a) => [a.name, a.level, a.health]),
    [
      ['system', 'RAID1', 'ok'],
      ['vmdata', 'RAID10', 'critical'],
    ],
  );
  assert.equal(r.drives.length, 6);
  const rbld = r.drives.find((d) => d.slot === '32:4');
  assert.equal(rbld.health, 'warning');
  assert.equal(rbld.serial, 'ZC20A1B9');
  assert.equal(rbld.array, 'vmdata');
  const pred = r.drives.find((d) => d.slot === '32:3');
  assert.equal(pred.health, 'warning');
  assert.match(pred.notes, /predictive/);
  assert.equal(r.missingTools.length, 0);
});

test('storcli: nessun controller => nessun errore', () => {
  const none = JSON.stringify({
    Controllers: [{ 'Command Status': { Status: 'Failure', Description: 'No Controller found' } }],
  });
  const r = parseReport(fx.report({ host: 'x', sections: { storcli_ctrl: none } }));
  assert.equal(r.controllers.length, 0);
  assert.equal(r.errors.length, 0);
});

test('ssacli: tutto OK', () => {
  const r = parseReport(
    fx.report({ host: 'pbs', sections: { ssacli_status: fx.ssacliStatus, ssacli_config: fx.ssacliConfig } }),
  );
  assert.equal(r.controllers[0].model, 'Smart Array P440ar');
  assert.equal(r.controllers[0].serial, 'PDNLH0BRH8A0WH');
  assert.equal(r.controllers[0].battery.health, 'ok');
  assert.equal(r.arrays[0].level, 'RAID 1');
  assert.ok([...r.arrays, ...r.drives].every((x) => x.health === 'ok'));
});

test('ssacli: disco guasto e array in Interim Recovery Mode', () => {
  const r = parseReport(
    fx.report({
      host: 'h',
      sections: { ssacli_status: fx.ssacliStatus, ssacli_config: fx.ssacliConfigFailed },
    }),
  );
  assert.equal(r.arrays[0].health, 'critical');
  assert.equal(r.drives.find((d) => d.slot === '1I:1:2').health, 'critical');
  assert.equal(r.drives.find((d) => d.slot === '2I:1:5').health, 'warning');
});

test('arcconf: logical device degradato e disco guasto', () => {
  const r = parseReport(fx.report({ host: 'h', sections: { arcconf_1: fx.arcconfConfig } }));
  assert.equal(r.controllers[0].model, 'Adaptec ASR8405');
  assert.equal(r.arrays[0].health, 'critical');
  assert.equal(r.drives.length, 2);
  assert.equal(r.drives[1].health, 'critical');
  assert.equal(r.drives[1].serial, 'Z1X0BBBB');
});

test('mdadm: array sano e array degradato con disco (F)', () => {
  const ok = parseReport(fx.report({ host: 'h', sections: { mdstat: fx.mdstatOk } }));
  assert.equal(ok.arrays[0].health, 'ok');
  const bad = parseReport(fx.report({ host: 'h', sections: { mdstat: fx.mdstatDegraded } }));
  assert.equal(bad.arrays.find((a) => a.name === 'md1').health, 'critical');
  assert.match(bad.arrays.find((a) => a.name === 'md1').state, /ricostruzione 12.6%/);
  assert.equal(bad.drives.find((d) => d.slot === 'sdd').health, 'critical');
});

test('controller rilevato con lspci ma tool mancante => suggerimento', () => {
  const lspci =
    '02:00.0 RAID bus controller [0104]: Broadcom / LSI MegaRAID SAS-3 3108 [Invader] [1000:005d] (rev 02)\n03:00.0 Serial Attached SCSI controller [0107]: Broadcom / LSI SAS3008 [1000:0097]';
  const r = parseReport(fx.report({ host: 'h', sections: { lspci, tools: '' } }));
  assert.equal(r.missingTools.length, 1);
  assert.equal(r.missingTools[0].tool, 'storcli');
  const r2 = parseReport(fx.report({ host: 'h', sections: { lspci, tools: 'storcli64' } }));
  assert.equal(r2.missingTools.length, 0);
});
