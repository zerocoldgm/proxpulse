import { Link } from 'react-router-dom';
import { ArrowUpRight, CircleCheck, ShieldAlert, Info } from 'lucide-react';
import { Card, CardHeader, StatusBadge, TypeBadge, MaintenanceBadge, tone } from './ui.jsx';
import { SEV_ICON } from './health.jsx';
import { ago } from '../format.js';

const STATUS_ORDER = { offline: 0, critical: 1, warning: 2 };
const RANK = { offline: 3, critical: 2, warning: 1 };
const MAX_ISSUES = 3;

/** Sede collegata (non in attesa del primo controllo, non disattivata) con problemi. */
export const hasProblems = (s) => s.status in STATUS_ORDER;

const countText = (issues) => {
  const n = (sev) => issues.filter((i) => i.severity === sev).length;
  const crit = n('critical');
  const warn = n('warning');
  // "offline" lo dice già il badge di stato
  return [crit && `${crit} ${crit === 1 ? 'critico' : 'critici'}`, warn && `${warn} attenzione`]
    .filter(Boolean)
    .join(' · ');
};

function ProblemRow({ s }) {
  const issues = s.issues
    .filter((i) => i.severity in RANK)
    .sort((a, b) => RANK[b.severity] - RANK[a.severity] || Boolean(a.unverified) - Boolean(b.unverified));
  const shown = issues.slice(0, MAX_ISSUES);
  const more = issues.length - shown.length;

  return (
    <li>
      <Link
        to={`/servers/${s.id}`}
        className="group grid gap-3 px-5 py-4 transition hover:bg-surface-2/60 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_auto] md:gap-6"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate font-semibold" title={s.name}>
              {s.name}
            </span>
            <TypeBadge type={s.type} />
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <StatusBadge status={s.status} />
            <span className="text-xs text-muted">{countText(issues)}</span>
          </div>
          {s.maintenanceUntil && (
            <div className="mt-2">
              <MaintenanceBadge untilIso={s.maintenanceUntil} />
            </div>
          )}
          {s.status === 'offline' && s.lastReportAt && (
            <p className="mt-1.5 text-[11px] text-faint">ultimi dati ricevuti {ago(s.lastReportAt)}</p>
          )}
        </div>

        <ul className="min-w-0 space-y-2">
          {shown.map((i) => {
            const Icon = SEV_ICON[i.severity] || Info;
            return (
              <li key={i.key || i.message} className="flex items-start gap-2.5">
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone(i.severity).text}`} />
                <div className="min-w-0">
                  <p className="line-clamp-2 text-sm">{i.message}</p>
                  <p className="text-xs text-muted">
                    {[
                      i.node && `nodo ${i.node}`,
                      i.firstSeen && `da ${ago(i.firstSeen)}`,
                      i.unverified && 'ultimo stato noto',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    {i.ackedAt && <span className="text-info"> · preso in carico</span>}
                  </p>
                </div>
              </li>
            );
          })}
          {more > 0 && (
            <li className="pl-6.5 text-xs text-muted">
              e {more === 1 ? 'un altro problema' : `altri ${more} problemi`}
            </li>
          )}
        </ul>

        <span className="hidden items-center gap-1 self-center text-xs text-muted transition group-hover:text-accent md:flex">
          Dettagli <ArrowUpRight className="h-3.5 w-3.5" />
        </span>
      </Link>
    </li>
  );
}

/** Riepilogo delle sole sedi collegate che hanno problemi, dalla più grave. */
export function ProblemServers({ servers }) {
  const connected = servers.filter((s) => !s.pending && s.enabled !== false);
  const bad = connected
    .filter(hasProblems)
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name));

  return (
    <Card className="mb-6">
      <CardHeader
        icon={ShieldAlert}
        title="Sedi con problemi"
        subtitle={
          bad.length
            ? `${bad.length} ${bad.length === 1 ? 'sede richiede' : 'sedi richiedono'} attenzione su ${connected.length}`
            : 'Riepilogo delle sole sedi che richiedono attenzione'
        }
        right={
          <Link to="/alerts" className="shrink-0 text-xs text-muted hover:text-accent">
            Avvisi →
          </Link>
        }
      />
      {bad.length ? (
        <ul className="divide-y divide-line/70">
          {bad.map((s) => (
            <ProblemRow key={s.id} s={s} />
          ))}
        </ul>
      ) : (
        <div className="flex items-center gap-3 px-5 py-5 text-sm text-muted">
          <CircleCheck className="h-5 w-5 shrink-0 text-ok" />
          {connected.length === 1
            ? 'La sede collegata funziona correttamente.'
            : `Nessun problema: tutte le ${connected.length} sedi collegate funzionano correttamente.`}
        </div>
      )}
    </Card>
  );
}
