import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHwRaid, parseTempC } from './hwraid.js';
import { splitSections } from './sections.js';
import { parseAgentReport } from './report.js';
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

test('ssacli detail: estrae modello, seriale, firmware, temperatura e usura SSD', () => {
  const r = parseReport(
    fx.report({
      host: 'pbs',
      sections: { ssacli_status: fx.ssacliStatus, ssacli_detail: fx.ssacliDetail },
    }),
  );
  assert.equal(r.controllers[0].model, 'Smart Array P440ar');
  assert.equal(r.controllers[0].serial, 'PDNLH0BRH8A0WH');
  assert.equal(r.controllers[0].firmware, '7.00');
  assert.equal(r.arrays[0].level, 'RAID 1');
  assert.equal(r.arrays[0].health, 'ok');
  assert.equal(r.drives.length, 2);
  const d1 = r.drives.find((d) => d.slot === '1I:1:1');
  assert.equal(d1.serial, 'K4G0A1B2C3D4');
  assert.match(d1.model, /MO0400JFFCF/);
  assert.equal(d1.tempC, 33);
  assert.equal(d1.temperature, '33°C');
  assert.equal(d1.wearout, 94);

  const warn = parseReport(
    fx.report({
      host: 'pbs',
      sections: { ssacli_detail: fx.ssacliDetailWarn },
    }),
  );
  assert.equal(warn.arrays[0].level, 'RAID 10');
  assert.equal(warn.arrays[0].health, 'critical');
  const hot = warn.drives.find((d) => d.slot === '1I:1:1');
  assert.equal(hot.tempC, 67);
  assert.equal(hot.wearout, 14);
  assert.equal(hot.serial, 'HPE-SSD-001');
  assert.equal(warn.drives.find((d) => d.slot === '1I:1:2').health, 'critical');
});

test('parseTempC e sezione disk_smart nei report agent', () => {
  assert.equal(parseTempC(' 29C (84.20 F)'), 29);
  assert.equal(parseTempC('41 C'), 41);
  assert.equal(parseTempC('250C'), null);
  assert.equal(parseTempC('n/a'), null);

  const parsed = parseAgentReport(
    [
      '===PP:meta===',
      'agent_version=8',
      'hostname=pve01',
      'product=pve',
      '===PP:disk_smart===',
      JSON.stringify([
        { dev: '/dev/sda', temp: 58, reallocated: 3, pending: 1, uncorrectable: 0 },
        { dev: '/dev/nvme0n1', temp: 42, mediaErrors: 2 },
        { dev: '../malevolo', temp: 30 },
        { dev: '/dev/sdb', temp: 999, reallocated: -5 },
      ]),
    ].join('\n'),
  );
  assert.deepEqual(parsed.smart['/dev/sda'], { temp: 58, reallocated: 3, pending: 1, uncorrectable: 0 });
  assert.deepEqual(parsed.smart['/dev/nvme0n1'], { temp: 42, mediaErrors: 2 });
  assert.equal(parsed.smart['../malevolo'], undefined);
  assert.equal(parsed.smart['/dev/sdb'], undefined);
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

test('report costruiti per rallentare il server: interpretati comunque in un attimo', () => {
  const n = 300_000;
  const spaces = ' '.repeat(n);
  const hostile = [
    `===PP:meta===\nhostname=a\nproduct=pve\n===PP:api /version===\n${spaces}x\n===PP:tools===\n`,
    `===PP:meta===\nhostname=a\n===PP:arcconf_1===\nx${spaces}y\n   Device #0${spaces}\n   State${spaces}: Online\n`,
    `===PP:meta===\nhostname=a\n===PP:ssacli_status===\nSmart Array in Slot 1\n${spaces}x\n`,
    `===PP:meta===\nhostname=a\n===PP:ssacli_config===\nSmart Array in Slot 1\n   physicaldrive 1 (${')'.repeat(n)}x\n`,
    `===PP:meta===\nhostname=a\n===PP:mdstat===\nmd0 : active raid1 sda1[0]\n      ${'9'.repeat(n)}\n`,
    `===PP:meta===\nhostname=a\n===PP:arcconf_1===\n   Device #0\n   State : Online\n   Model : x\n   Reported Location : ${'('.repeat(n)}\n`,
  ];
  const started = Date.now();
  for (const text of hostile) parseAgentReport(text);
  assert.ok(Date.now() - started < 1500, `troppo lento: ${Date.now() - started} ms`);
});

test('report anomali: nome del nodo ripulito, tool RAID illeggibile segnalato senza perdere il resto', () => {
  const r = parseAgentReport(
    [
      '===PP:meta===',
      'agent_version=99999999',
      'hostname=pve\u001b[31m 01/../x',
      'product=pve',
      'pve=pve-manager\u0007/8.3',
      '===PP:storcli_ctrl===',
      JSON.stringify({
        Controllers: [
          null,
          {
            'Command Status': { Status: 'Success' },
            'Response Data': {
              Basics: { Controller: { x: 1 }, Model: ['PERC'], 'Serial Number': 12345 },
              Status: 'ok',
              'VD LIST': [{ 'DG/VD': 7, State: '__proto__', Name: {} }, 'x'],
              'PD LIST': { not: 'a list' },
            },
          },
        ],
      }),
      '===PP:mdstat===',
      'md0 : active raid1 sdb1[1] sda1[0]',
      '      1046528 blocks super 1.2 [2/2] [UU]',
    ].join('\n'),
  );
  assert.equal(r.node, 'pve__31m_01_.._x');
  assert.equal(r.agentVersion, 9999);
  assert.equal(r.system, 'pve-manager /8.3');
  const ctrl = r.hw.controllers.find((c) => c.tool === 'storcli');
  assert.deepEqual([ctrl.id, ctrl.model, ctrl.serial], ['c0', 'MegaRAID', '12345']);
  assert.deepEqual(
    r.hw.arrays.map((a) => [a.name, a.health]),
    [
      ['VD undefined', 'warning'],
      ['md0', 'ok'],
    ],
  );
});
