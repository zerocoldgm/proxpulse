// @ts-check
import { guestBackupState, newestByStore, storeBackupState } from '../../../shared/health.js';
import { ageText, fmtTime } from './format.js';

/** Task falliti recenti e backup delle VM/CT / datastore PBS (profilo completo). */
export function evaluateBackupsRule(snapshot, t, add) {
  if (snapshot.profile === 'essential') return;

  const since = Date.now() / 1000 - t.failedTaskHours * 3600;
  for (const task of snapshot.failedTasks || []) {
    if (task.starttime < since) continue;
    const isBackup = /vzdump|backup|verif|sync|garbage|prune/i.test(task.type);
    add(
      isBackup ? 'warning' : 'info',
      'task',
      `Task ${task.type}${task.id ? ` ${task.id}` : ''} fallito su ${task.node}: ${task.status}`,
      { node: task.node },
    );
  }

  const backups = snapshot.backups;
  if (!backups) return;
  const ignored = new Set(snapshot.backupIgnore || []);
  const now = Date.now() / 1000;
  const context = { complete: Boolean(backups.complete), thresholds: t, now };

  for (const g of backups.guests || []) {
    const state = guestBackupState(g, { ...context, ignored: ignored.has(g.vmid) });
    const who = `${g.type} ${g.vmid}${g.name ? ` (${g.name})` : ''}`;
    const where = { node: g.node, target: g.vmid };
    if (state.kind === 'nojob')
      add(state.status, 'backup', `${who} non è in nessun job di backup`, {
        ...where,
        id: `bk-nojob|${g.vmid}`,
      });
    else if (state.kind === 'none')
      add(state.status, 'backup', `${who}: nessun backup trovato`, { ...where, id: `bk-none|${g.vmid}` });
    else if (state.kind === 'old')
      add(state.status, 'backup', `${who}: ultimo backup ${ageText(state.age)} (${fmtTime(g.last * 1000)})`, {
        ...where,
        id: `bk-old|${g.vmid}`,
      });
  }

  if (backups.groups) {
    for (const [store, last] of newestByStore(backups.groups)) {
      const state = storeBackupState(last, context);
      if (state.kind !== 'old') continue;
      add(
        state.status,
        'backup',
        `Datastore ${store}: nessun nuovo backup da ${ageText(state.age).replace(' fa', '')}`,
        { target: store, id: `bk-store|${store}` },
      );
    }
  }
  for (const s of backups.errors || [])
    add('info', 'backup', `Impossibile leggere l'elenco dei backup di ${s}: controllo dell'età sospeso`);
}
