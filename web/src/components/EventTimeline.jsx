import { useState } from 'react';
import { AlertTriangle, BellRing, CheckCircle2, HardDrive, Wrench } from 'lucide-react';
import { Segmented, StatusBadge } from './ui.jsx';
import { CATEGORY_LABEL, ago, dateTime } from '../format.js';

const KIND_META = {
  open: {
    label: 'Problema aperto',
    icon: AlertTriangle,
    dot: 'border-crit/40 bg-crit/15 text-crit',
  },
  resolved: {
    label: 'Risolto',
    icon: CheckCircle2,
    dot: 'border-ok/40 bg-ok/15 text-ok',
  },
  reminder: {
    label: 'Promemoria',
    icon: BellRing,
    dot: 'border-warn/40 bg-warn/15 text-warn',
  },
  disk_swapped: {
    label: 'Disco sostituito',
    icon: HardDrive,
    dot: 'border-accent/40 bg-accent/15 text-accent-text',
  },
  maintenance_start: {
    label: 'Manutenzione',
    icon: Wrench,
    dot: 'border-info/40 bg-info/15 text-info',
  },
  maintenance_end: {
    label: 'Fine manutenzione',
    icon: CheckCircle2,
    dot: 'border-ok/40 bg-ok/15 text-ok',
  },
};

/** @type {[string, string][]} */
const FILTERS = [
  ['all', 'Tutti'],
  ['issues', 'Problemi'],
  ['disks', 'Dischi e RAID'],
  ['maintenance', 'Manutenzione'],
];

/**
 * Timeline visiva cronologica di incidenti, sostituzioni disco rilevate automaticamente e manutenzioni.
 * @param {{ events: any[], filterable?: boolean, showServer?: boolean, emptyText?: string }} props
 */
export function EventTimeline({
  events = [],
  filterable = false,
  showServer = true,
  emptyText = 'Nessun cambiamento di stato registrato finora.',
}) {
  const [filter, setFilter] = useState('all');

  const shown = events.filter((e) => {
    if (filter === 'issues') return e.kind === 'open' || e.kind === 'resolved' || e.kind === 'reminder';
    if (filter === 'disks')
      return (
        e.kind === 'disk_swapped' || e.category === 'disk' || e.category === 'zfs' || e.category === 'hwraid'
      );
    if (filter === 'maintenance')
      return e.kind === 'maintenance_start' || e.kind === 'maintenance_end' || e.category === 'maintenance';
    return true;
  });

  if (!events.length) {
    return <p className="px-5 py-6 text-sm text-muted">{emptyText}</p>;
  }

  return (
    <div className="p-5">
      {filterable && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <Segmented label="Filtra cronologia eventi" value={filter} onChange={setFilter} options={FILTERS} />
          <span className="text-xs text-faint">
            {shown.length} {shown.length === 1 ? 'evento' : 'eventi'}
          </span>
        </div>
      )}

      {!shown.length ? (
        <p className="py-4 text-sm text-muted">Nessun evento per questo filtro.</p>
      ) : (
        <ol className="relative space-y-3 before:absolute before:bottom-3 before:left-[15px] before:top-3 before:w-px before:bg-line">
          {shown.map((e, i) => {
            const meta = KIND_META[e.kind] || KIND_META.open;
            const Icon = meta.icon;
            const badgeStatus =
              e.kind === 'resolved' || e.kind === 'maintenance_end'
                ? 'ok'
                : e.kind === 'disk_swapped' || e.kind === 'maintenance_start'
                  ? 'info'
                  : e.severity || 'warning';
            const cat =
              e.category === 'maintenance' ? 'Manutenzione' : CATEGORY_LABEL[e.category] || e.category || '';
            return (
              <li key={`${e.at || ''}-${i}`} className="relative flex items-start gap-3.5 pl-1">
                <span
                  className={`relative z-10 mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full border ${meta.dot}`}
                  aria-hidden="true"
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0 flex-1 rounded-xl border border-line/80 bg-surface-2/40 px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={badgeStatus} label={meta.label} />
                      {showServer && e.server && (
                        <span className="text-xs font-medium text-fg">{e.server}</span>
                      )}
                      {cat && <span className="text-xs text-muted">· {cat}</span>}
                      {e.muted && (
                        <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-muted">
                          in manutenzione
                        </span>
                      )}
                    </div>
                    <time dateTime={e.at} title={dateTime(e.at)} className="text-xs tabular-nums text-faint">
                      {ago(e.at)} · {dateTime(e.at)}
                    </time>
                  </div>
                  <p className="mt-1 text-sm text-fg/95">{e.message}</p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
