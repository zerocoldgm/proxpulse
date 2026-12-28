import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../lib/store.js';
import { createDiskRadar } from './disk-radar.js';

function makeRadar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-radar-'));
  const store = createStore({ dir });
  store.open();
  const radar = createDiskRadar({ store });
  return { radar, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const server = { id: 'srv-1', site: 'Milano', name: 'Cluster' };
const thresholds = { diskTempWarn: 55, diskTempCrit: 65, wearoutWarn: 20, wearoutCrit: 5 };

test('disk-radar rileva trend errori SMART in crescita, rischio doppio guasto RAID e sostituzione disco', () => {
  const { radar, cleanup } = makeRadar();
  try {
    const t0 = new Date('2026-12-20T10:00:00Z');
    const t1 = new Date('2026-12-21T10:00:00Z');
    const t2 = new Date('2026-12-22T10:00:00Z');

    // Giorno 1: disco sano con 1 settore riallocato
    const snap1 = {
      id: server.id,
      disks: [
        {
          node: 'pve01',
          devpath: '/dev/sdc',
          model: 'WD Red',
          serial: 'SN-OLD-001',
          health: 'PASSED',
          reallocated: 1,
          temp: 38,
        },
      ],
      pools: [{ node: 'pve01', name: 'rpool', health: 'ONLINE' }],
      hwraid: [],
    };
    const r1 = radar.observe(server, snap1, thresholds, t0);
    assert.equal(r1.swapEvents.length, 0);
    assert.equal(r1.radar.byKey['pve:pve01:/dev/sdc'].level, 'watch');
    assert.equal(r1.radar.arrayRisks.length, 0);

    // Giorno 2: errori SMART aumentano da 1 a 9 e il pool è degradato -> "soon" + rischio doppio guasto!
    const snap2 = {
      ...snap1,
      disks: [{ ...snap1.disks[0], reallocated: 9 }],
      pools: [{ node: 'pve01', name: 'rpool', health: 'DEGRADED' }],
    };
    const r2 = radar.observe(server, snap2, thresholds, t1);
    assert.equal(r2.radar.byKey['pve:pve01:/dev/sdc'].level, 'soon');
    assert.equal(r2.radar.byKey['pve:pve01:/dev/sdc'].deltaBad, 8);
    assert.equal(r2.radar.arrayRisks.length, 1);
    assert.equal(r2.radar.arrayRisks[0].doubleRisk, true);
    assert.match(r2.radar.arrayRisks[0].message, /Rischio perdita dati alto/);

    // Giorno 3: disco sostituito fisicamente nella stessa baia (nuovo seriale!) -> evento automatico
    const snap3 = {
      ...snap1,
      disks: [{ ...snap1.disks[0], serial: 'SN-NEW-999', reallocated: 0 }],
      pools: [{ node: 'pve01', name: 'rpool', health: 'ONLINE' }],
    };
    const r3 = radar.observe(server, snap3, thresholds, t2);
    assert.equal(r3.swapEvents.length, 1);
    assert.equal(r3.swapEvents[0].kind, 'disk_swapped');
    assert.match(r3.swapEvents[0].message, /SN-OLD-001 → SN-NEW-999/);
    assert.equal(r3.radar.byKey['pve:pve01:/dev/sdc'].level, 'ok');
  } finally {
    cleanup();
  }
});
