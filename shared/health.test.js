import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deviceStatus,
  diskStatus,
  guestBackupState,
  hwDriveProblems,
  hwDriveStatus,
  newestByStore,
  poolProblems,
  poolStatus,
  storageStatus,
  storeBackupState,
} from './health.js';

const t = {
  wearoutWarn: 20,
  wearoutCrit: 5,
  diskTempWarn: 55,
  diskTempCrit: 65,
  storageWarn: 80,
  storageCrit: 90,
  guestBackupWarnHours: 36,
  guestBackupCritHours: 72,
};
const HOUR = 3600;
const now = 1_000_000;
const kinds = (problems) => problems.map((p) => p.kind);

test('disco: SMART fallito e usura contano, SMART sconosciuto resta in attesa', () => {
  assert.equal(diskStatus({ health: 'PASSED', wearout: 80 }, t), 'ok');
  assert.equal(diskStatus({ health: 'FAILED', wearout: null }, t), 'critical');
  assert.equal(diskStatus({ health: 'PASSED', wearout: 20 }, t), 'warning');
  assert.equal(diskStatus({ health: 'PASSED', wearout: 5 }, t), 'critical');
  assert.equal(diskStatus({ health: 'UNKNOWN', wearout: null }, t), 'pending');
  assert.equal(diskStatus({ health: 'UNKNOWN', wearout: 3 }, t), 'critical');
  assert.equal(diskStatus({ health: 'PASSED', wearout: null, temp: 55 }, t), 'warning');
  assert.equal(diskStatus({ health: 'PASSED', wearout: null, temp: 66 }, t), 'critical');
  assert.equal(diskStatus({ health: 'PASSED', wearout: null, reallocated: 2 }, t), 'warning');
  assert.equal(diskStatus({ health: 'PASSED', wearout: null, mediaErrors: 1 }, t), 'warning');
});

test('dischi RAID hardware: temperatura e usura SSD aggravano lo stato', () => {
  assert.equal(hwDriveStatus({ health: 'ok', tempC: 35, wearout: 90 }, t), 'ok');
  assert.equal(hwDriveStatus({ health: 'ok', tempC: 56, wearout: 90 }, t), 'warning');
  assert.equal(hwDriveStatus({ health: 'ok', tempC: 66, wearout: 90 }, t), 'critical');
  assert.equal(hwDriveStatus({ health: 'ok', tempC: 35, wearout: 15 }, t), 'warning');
  assert.equal(hwDriveStatus({ health: 'ok', tempC: 35, wearout: 4 }, t), 'critical');
  assert.deepEqual(kinds(hwDriveProblems({ health: 'ok', tempC: 67, wearout: 12 }, t)), ['hot', 'worn']);
});

test('riga di un pool: un disco guasto è critico, il suo gruppo solo da guardare', () => {
  assert.equal(deviceStatus({ state: 'ONLINE', leaf: true }), 'ok');
  assert.equal(deviceStatus({ state: 'FAULTED', leaf: true }), 'critical');
  assert.equal(deviceStatus({ state: 'DEGRADED', leaf: false }), 'warning');
  assert.equal(deviceStatus({ state: 'ONLINE', leaf: true, cksum: '12' }), 'warning');
  assert.equal(deviceStatus({ state: '', leaf: false }), 'pending');
});

test('pool ONLINE: errori di I/O, disco anomalo ed errori sui dati non passano per sani', () => {
  const disk = (extra) => ({ name: 'sda', state: 'ONLINE', leaf: true, ...extra });
  const pool = (devices, extra) => ({ health: 'ONLINE', errors: 'No known data errors', devices, ...extra });

  assert.equal(poolStatus(pool([disk()])), 'ok');
  assert.deepEqual(kinds(poolProblems(pool([disk({ read: '3' })]))), ['io']);
  assert.equal(poolStatus(pool([disk({ read: '3' })])), 'warning');
  assert.equal(poolStatus(pool([disk({ state: 'REMOVED' })])), 'critical');
  assert.deepEqual(kinds(poolProblems(pool([disk()], { errors: '2 data errors, use -v' }))), ['errors']);
});

test('pool degradato: il gruppo non raddoppia il problema del suo disco', () => {
  const pool = {
    health: 'DEGRADED',
    devices: [
      {
        name: 'mirror-0',
        state: 'DEGRADED',
        children: [
          { name: 'sda', state: 'ONLINE', leaf: true },
          { name: 'sdb', state: 'FAULTED', leaf: true },
        ],
      },
    ],
  };
  const problems = poolProblems(pool);
  assert.deepEqual(kinds(problems), ['health', 'device']);
  assert.deepEqual(problems[1].device.path, ['mirror-0', 'sdb']);
  assert.equal(poolStatus(pool), 'critical');
});

test('storage: errore, non attivo e riempimento', () => {
  const s = (extra) => ({ active: true, used: 10, total: 100, ...extra });
  assert.equal(storageStatus(s(), t), 'ok');
  assert.equal(storageStatus(s({ error: 'timeout' }), t), 'critical');
  assert.equal(storageStatus(s({ active: false }), t), 'warning');
  assert.equal(storageStatus(s({ used: 85 }), t), 'warning');
  assert.equal(storageStatus(s({ used: 95 }), t), 'critical');
  assert.equal(storageStatus(s({ used: 0, total: 0 }), t), 'ok');
});

test('backup di una VM/CT: ogni caso ha il suo tipo', () => {
  const state = (guest, extra) =>
    guestBackupState(guest, { complete: true, ignored: false, thresholds: t, now, ...extra });

  assert.deepEqual(state({ inJob: true, last: now - HOUR }), { status: 'ok', kind: 'ok', age: HOUR });
  assert.equal(state({ inJob: true, last: now - 40 * HOUR }).status, 'warning');
  assert.deepEqual(state({ inJob: true, last: now - 80 * HOUR }), {
    status: 'critical',
    kind: 'old',
    age: 80 * HOUR,
  });
  assert.deepEqual(state({ inJob: true, last: null }), { status: 'warning', kind: 'none' });
  assert.deepEqual(state({ inJob: false, last: now - HOUR }), { status: 'warning', kind: 'nojob' });
  assert.deepEqual(state({ inJob: false }, { ignored: true }), { status: 'disabled', kind: 'ignored' });
});

test('elenco dei backup incompleto: nessun allarme su ciò che non si è potuto leggere', () => {
  const partial = { complete: false, ignored: false, thresholds: t, now };
  assert.equal(guestBackupState({ inJob: true, last: null }, partial).kind, 'unverified');
  assert.equal(guestBackupState({ inJob: true, last: now - 80 * HOUR }, partial).kind, 'unverified');
  // un backup recente visto è una certezza anche con l'elenco incompleto
  assert.equal(guestBackupState({ inJob: true, last: now - HOUR }, partial).kind, 'ok');
  assert.equal(storeBackupState(0, partial).kind, 'unverified');
  assert.equal(storeBackupState(now - 80 * HOUR, partial).status, 'pending');
});

test('datastore di Backup Server: vuoto, fermo, a posto', () => {
  const context = { complete: true, thresholds: t, now };
  assert.deepEqual(storeBackupState(0, context), { status: 'pending', kind: 'empty' });
  assert.equal(storeBackupState(now - HOUR, context).kind, 'ok');
  assert.equal(storeBackupState(now - 40 * HOUR, context).status, 'warning');
  assert.equal(storeBackupState(now - 80 * HOUR, context).status, 'critical');

  const newest = newestByStore([
    { store: 'a', last: 10 },
    { store: 'a', last: 30 },
    { store: 'b', last: null },
  ]);
  assert.deepEqual(
    [...newest],
    [
      ['a', 30],
      ['b', 0],
    ],
  );
});
