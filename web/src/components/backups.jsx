import { useState } from 'react';
import { ArchiveRestore, EyeOff, Eye } from 'lucide-react';
import { api } from '../api.js';
import { ago, dateTime } from '../format.js';
import { Card, CardHeader, ScrollX, StatusBadge } from './ui.jsx';
import { severityRank } from '../../../shared/severity.js';

/** Stato del backup di una VM/CT con le soglie della sede. */
function guestState(g, b, ignored, t, now) {
  if (ignored) return ['disabled', 'Escluso'];
  if (g.inJob === false) return ['warning', 'Nessun job'];
  if (!g.last) return b.complete ? ['warning', 'Nessun backup'] : ['pending', 'Non verificabile'];
  const hours = (now - g.last) / 3600;
  if (hours >= t.guestBackupCritHours) return ['critical', 'Troppo vecchio'];
  if (hours >= t.guestBackupWarnHours) return ['warning', 'Vecchio'];
  return ['ok', 'OK'];
}

function PveBackups({ server, b, thresholds, now, onChange }) {
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState('');
  const ignored = new Set(server.backupIgnore || []);
  const rows = b.guests
    .map((g) => ({ g, state: guestState(g, b, ignored.has(g.vmid), thresholds, now) }))
    .sort(
      (x, y) => severityRank(y.state[0]) - severityRank(x.state[0]) || Number(x.g.vmid) - Number(y.g.vmid),
    );
  const visible = showAll ? rows : rows.filter((r) => r.state[0] !== 'ok');
  const toggle = (vmid, ignore) =>
    api
      .put(`/servers/${server.id}/backup-ignore`, { vmid, ignore })
      .then(() => setError(''))
      .then(onChange)
      .catch((err) => setError(err.message));

  return (
    <>
      <div className="flex flex-wrap gap-x-6 gap-y-1 border-b border-line px-5 py-3 text-xs text-muted">
        <span>
          Avviso se l'ultimo backup ha più di {thresholds.guestBackupWarnHours} ore, critico oltre{' '}
          {Math.round(thresholds.guestBackupCritHours / 24)} giorni
        </span>
        <span>Storage letti: {b.storages.join(', ') || 'nessuno con backup'}</span>
        {!b.jobsKnown && <span className="text-warn">Job di backup non letti: aggiorna l'agent</span>}
        {b.errors.length > 0 && (
          <span className="text-warn">
            Elenco non leggibile da: {b.errors.join(', ')} (età non verificata)
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="px-5 pt-3 text-sm text-crit">
          {error}
        </p>
      )}
      {visible.length ? (
        <ScrollX label="Backup delle VM/CT">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-faint">
                <th className="px-5 py-2.5 font-medium">Stato</th>
                <th className="px-3 py-2.5 font-medium">VM / CT</th>
                <th className="px-3 py-2.5 font-medium">Nodo</th>
                <th className="px-3 py-2.5 font-medium">Ultimo backup</th>
                <th className="px-5 py-2.5">
                  <span className="sr-only">Azioni</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {visible.map(({ g, state: [st, label] }) => (
                <tr key={g.vmid} className={st === 'disabled' ? 'text-muted' : ''}>
                  <td className="px-5 py-2.5">
                    <StatusBadge status={st} label={label} />
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="font-mono text-xs text-muted">
                      {g.type} {g.vmid}
                    </span>{' '}
                    {g.name}
                  </td>
                  <td className="px-3 py-2.5 text-muted">{g.node}</td>
                  <td className="px-3 py-2.5 tabular-nums">
                    {g.last ? (
                      <>
                        {ago(g.last * 1000)} <span className="text-xs text-faint">({dateTime(g.last)})</span>
                      </>
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                  </td>
                  <td className="px-5 py-2.5 text-right">
                    <button
                      className="btn-ghost px-2.5 py-1 text-xs"
                      onClick={() => toggle(g.vmid, st !== 'disabled')}
                      title={
                        st === 'disabled'
                          ? 'Torna a controllare il backup di questa macchina'
                          : 'Non controllare il backup di questa macchina (es. macchina di test)'
                      }
                    >
                      {st === 'disabled' ? (
                        <Eye className="h-3.5 w-3.5" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5" />
                      )}
                      {st === 'disabled' ? 'Controlla' : 'Escludi'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollX>
      ) : (
        <p className="px-5 py-5 text-sm text-ok">Tutte le {rows.length} VM/CT hanno un backup recente.</p>
      )}
      {rows.length > visible.length || showAll ? (
        <button
          className="w-full border-t border-line px-5 py-2.5 text-xs text-muted hover:text-accent"
          onClick={() => setShowAll(!showAll)}
        >
          {showAll ? 'Mostra solo quelle da controllare' : `Mostra tutte le ${rows.length} VM/CT`}
        </button>
      ) : null}
    </>
  );
}

function PbsBackups({ b, thresholds, now }) {
  const stores = b.stores.map((store) => {
    const groups = b.groups.filter((g) => g.store === store);
    const last = Math.max(0, ...groups.map((g) => g.last || 0));
    const hours = last ? (now - last) / 3600 : null;
    const st =
      hours === null
        ? 'pending'
        : hours >= thresholds.guestBackupCritHours
          ? 'critical'
          : hours >= thresholds.guestBackupWarnHours
            ? 'warning'
            : 'ok';
    return { store, groups, last, st };
  });
  return (
    <ScrollX label="Backup ricevuti">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-faint">
            <th className="px-5 py-2.5 font-medium">Stato</th>
            <th className="px-3 py-2.5 font-medium">Datastore</th>
            <th className="px-3 py-2.5 font-medium">Gruppi</th>
            <th className="px-5 py-2.5 font-medium">Ultimo backup ricevuto</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/70">
          {stores.map((s) => (
            <tr key={s.store}>
              <td className="px-5 py-2.5">
                <StatusBadge
                  status={s.st}
                  label={{ ok: 'OK', warning: 'Fermo', critical: 'Fermo', pending: 'Vuoto' }[s.st]}
                />
              </td>
              <td className="px-3 py-2.5 font-medium">{s.store}</td>
              <td className="px-3 py-2.5 text-muted">{s.groups.length} VM/CT/host</td>
              <td className="px-5 py-2.5 tabular-nums">
                {s.last ? (
                  <>
                    {ago(s.last * 1000)} <span className="text-xs text-faint">({dateTime(s.last)})</span>
                  </>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {b.errors.length > 0 && (
        <p className="border-t border-line px-5 py-3 text-xs text-warn">
          Non leggibili: {b.errors.join(', ')}
        </p>
      )}
    </ScrollX>
  );
}

/** Scheda "Backup delle VM/CT" della pagina della sede. */
export function BackupsCard({ s, server, thresholds, onChange }) {
  const b = s.backups;
  const pbs = s.type === 'pbs';
  const now = new Date(s.lastCheck).getTime() / 1000; // età dei backup al momento del controllo
  return (
    <Card>
      <CardHeader
        icon={ArchiveRestore}
        title={pbs ? 'Backup ricevuti' : 'Backup delle VM/CT'}
        subtitle={
          pbs
            ? 'Ultimo backup arrivato in ogni datastore'
            : 'Ultimo backup di ogni macchina e presenza in un job di backup'
        }
      />
      {!b ? (
        <p className="px-5 py-5 text-sm text-muted">
          {server.mode === 'agent'
            ? "Dati non ancora disponibili: se non compaiono entro qualche minuto, aggiorna l'agent rieseguendo il comando di installazione sui nodi."
            : 'Nessuna VM/CT o nessun dato sui backup.'}
        </p>
      ) : pbs ? (
        <PbsBackups b={b} thresholds={thresholds} now={now} />
      ) : (
        <PveBackups server={server} b={b} thresholds={thresholds} now={now} onChange={onChange} />
      )}
    </Card>
  );
}
