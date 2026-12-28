import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, CircleCheck, ShieldAlert, Info, LifeBuoy, MapPin } from 'lucide-react';
import { Card, CardHeader, StatusBadge, TypeBadge, MaintenanceBadge, tone } from './ui.jsx';
import { SEV_ICON } from './health.jsx';
import { IssueRunbookModal } from './IssueRunbookModal.jsx';
import { ago } from '../format.js';
import { groupBySite } from '../sites.js';
import { bySeverity, isProblem } from '../../../shared/severity.js';

const MAX_ISSUES = 2;

/** Server collegato (non in attesa del primo controllo, non disattivato) con problemi. */
export const hasProblems = (s) => isProblem(s.status);

const countText = (issues) => {
  const n = (sev) => issues.filter((i) => i.severity === sev).length;
  const crit = n('critical');
  const warn = n('warning');
  return [crit && `${crit} ${crit === 1 ? 'critico' : 'critici'}`, warn && `${warn} attenzione`]
    .filter(Boolean)
    .join(' · ');
};

function ProblemRow({ s, onGuide }) {
  const issues = s.issues
    .filter((i) => isProblem(i.severity))
    .sort((a, b) => bySeverity(a, b) || Number(Boolean(a.unverified)) - Number(Boolean(b.unverified)));
  const shown = issues.slice(0, MAX_ISSUES);
  const more = issues.length - shown.length;
  const topIssue = shown[0];

  return (
    <li className="grid gap-3 px-5 py-3 transition hover:bg-surface-2/50 md:grid-cols-[minmax(0,13.5rem)_minmax(0,1fr)_auto] md:items-center md:gap-4">
      <Link to={`/servers/${s.id}`} className="group min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate font-semibold text-fg group-hover:text-accent-text" title={s.name}>
            {s.name}
          </span>
          <TypeBadge type={s.type} />
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <StatusBadge status={s.status} />
          {countText(issues) && <span className="text-xs text-muted">{countText(issues)}</span>}
        </div>
        {s.maintenanceUntil && (
          <div className="mt-1.5">
            <MaintenanceBadge untilIso={s.maintenanceUntil} />
          </div>
        )}
        {s.status === 'offline' && s.lastReportAt && (
          <p className="mt-1 text-[11px] text-faint">ultimi dati {ago(s.lastReportAt)}</p>
        )}
      </Link>

      <ul className="min-w-0 space-y-1">
        {shown.map((i) => {
          const Icon = SEV_ICON[i.severity] || Info;
          return (
            <li key={i.key || i.message} className="flex items-start gap-2">
              <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${tone(i.severity).text}`} />
              <div className="min-w-0">
                <p className="line-clamp-1 text-xs font-medium text-fg">{i.message}</p>
                <p className="text-[11px] text-muted">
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
          <li className="pl-5.5 text-[11px] font-medium text-accent-text">
            e {more === 1 ? 'un altro problema' : `altri ${more} problemi`}
          </li>
        )}
      </ul>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        {topIssue && (
          <button
            type="button"
            onClick={() => onGuide({ ...topIssue, server: s.name, serverId: s.id })}
            className="btn-ghost border-accent/35 px-2.5 py-1 text-xs text-accent-text hover:bg-accent/15"
            title="Apri la procedura guidata 1-2-3 per il problema principale"
          >
            <LifeBuoy className="h-3.5 w-3.5" /> Guida 1-2-3
          </button>
        )}
        <Link
          to={`/servers/${s.id}`}
          className="btn-ghost px-2.5 py-1 text-xs text-muted hover:text-accent-text"
        >
          Apri <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </li>
  );
}

/** Riepilogo compatto delle sole sedi con problemi e dei relativi server da controllare. */
export function ProblemServers({ servers }) {
  const [guideIssue, setGuideIssue] = useState(/** @type {any | null} */ (null));
  const connected = servers.filter((s) => !s.pending && s.enabled !== false);
  const sites = groupBySite(connected);
  const bad = sites
    .map((g) => ({
      ...g,
      bad: g.servers.filter(hasProblems).sort((a, b) => bySeverity(a, b) || a.name.localeCompare(b.name)),
    }))
    .filter((g) => g.bad.length)
    .sort((a, b) => bySeverity(a.bad[0], b.bad[0]) || a.name.localeCompare(b.name));
  const badServers = bad.reduce((n, g) => n + g.bad.length, 0);

  return (
    <>
      <Card className="overflow-hidden">
        <CardHeader
          icon={ShieldAlert}
          title="Sedi con problemi"
          subtitle={
            bad.length
              ? `${bad.length} ${bad.length === 1 ? 'sede' : 'sedi'} su ${sites.length} · ${badServers} server da controllare`
              : 'Riepilogo delle sole sedi che richiedono attenzione'
          }
          right={
            <Link to="/alerts" className="shrink-0 text-xs font-medium text-accent-text hover:underline">
              Tutti gli avvisi →
            </Link>
          }
        />
        {bad.length ? (
          <div className="divide-y divide-line/70">
            {bad.map((g) => (
              <section key={g.name}>
                <div className="flex items-center gap-2 bg-surface-2/40 px-5 py-2 text-xs">
                  <MapPin className="h-3.5 w-3.5 text-muted" />
                  <span className="font-semibold text-fg">{g.name}</span>
                  <span className="text-muted">
                    ·{' '}
                    {g.bad.length === g.servers.length
                      ? g.servers.length === 1
                        ? '1 server'
                        : `tutti i ${g.servers.length} server`
                      : `${g.bad.length} di ${g.servers.length} server`}{' '}
                    con problemi
                  </span>
                </div>
                <ul className="divide-y divide-line/60">
                  {g.bad.map((s) => (
                    <ProblemRow key={s.id} s={s} onGuide={setGuideIssue} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-3 px-5 py-5 text-sm text-muted">
            <CircleCheck className="h-5 w-5 shrink-0 text-ok" />
            {sites.length === 1
              ? 'La sede collegata funziona correttamente.'
              : `Nessun problema: tutte le ${sites.length} sedi collegate funzionano correttamente.`}
          </div>
        )}
      </Card>
      <IssueRunbookModal
        key={guideIssue ? guideIssue.key || guideIssue.message : 'none'}
        issue={guideIssue}
        onClose={() => setGuideIssue(null)}
      />
    </>
  );
}
