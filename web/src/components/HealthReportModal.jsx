import { useEffect } from 'react';
import { CheckCircle2, FileText, Printer, X } from 'lucide-react';
import Logo from './Logo.jsx';
import { RingGauge, StatusBadge } from './ui.jsx';
import { groupBySite } from '../sites.js';
import {
  certDaysLeft,
  certStatus,
  computeHealthScore,
  diskStatus,
  hwDriveStatus,
  poolStatus,
} from '../../../shared/health.js';
import { dateTime } from '../format.js';

/**
 * Report Salute Infrastruttura esportabile in PDF / Stampa con 1 clic (senza librerie pesanti).
 * Perfetto per controllo mensile o consegna al cliente/direzione.
 *
 * @param {{ open: boolean, overview: any, onClose: () => void }} props
 */
export function HealthReportModal({ open, overview, onClose }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !overview) return null;

  const { servers = [], thresholds = {}, issues = [], summary } = overview;
  const globalHealth = computeHealthScore(servers, thresholds);
  const sites = groupBySite(servers);
  const activeIssues = issues.filter((i) => i.severity !== 'info');
  const allCerts = servers.flatMap((s) =>
    (s.certs || []).map((c) => ({
      server: s.name,
      site: s.site,
      ...c,
      days: certDaysLeft(c),
      status: certStatus(c, thresholds),
    })),
  );
  const allUps = servers.flatMap((s) => (s.ups || []).map((u) => ({ server: s.name, site: s.site, ...u })));
  const generatedLabel = dateTime(new Date().toISOString());

  return (
    <div
      className="pp-report-backdrop fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Report Salute Infrastruttura"
        className="pp-report-sheet w-full max-w-4xl overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-2xl"
      >
        {/* Barra azioni (nascosta automaticamente in stampa/PDF) */}
        <div className="pp-no-print flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-2 px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FileText className="h-4 w-4 text-accent-text" />
            <span>Anteprima Report Salute (PDF / Stampa)</span>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => window.print()} className="btn-primary py-1.5 text-xs">
              <Printer className="h-3.5 w-3.5" />
              Stampa / Salva PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Chiudi anteprima report"
              className="btn-ghost px-2 py-1.5"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Contenuto impaginato del report */}
        <div className="space-y-6 p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
            <div className="flex items-center gap-3">
              <Logo className="h-10 w-10 shrink-0" />
              <div>
                <h1 className="text-xl font-bold tracking-tight">Report Salute Infrastruttura Proxmox</h1>
                <p className="text-xs text-muted">
                  Generato da ProxPulse il {generatedLabel} · {sites.length}{' '}
                  {sites.length === 1 ? 'sede' : 'sedi'} · {servers.length} server
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface-2/60 px-4 py-2.5">
              <RingGauge value={globalHealth.score} size={54} stroke={4.5} invert warn={88} crit={60} />
              <div>
                <div className="text-[10px] font-semibold tracking-wider text-muted uppercase">
                  Indice Salute
                </div>
                <div className="text-lg font-bold">
                  {globalHealth.score}/100 · {globalHealth.label}
                </div>
              </div>
            </div>
          </div>

          {/* 4 totali sintetici */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-line bg-surface-2/50 p-3.5">
              <div className="text-xs text-muted">Server online</div>
              <div className="mt-1 font-mono text-lg font-bold">
                {summary.servers.online}/{summary.servers.total}
              </div>
            </div>
            <div className="rounded-xl border border-line bg-surface-2/50 p-3.5">
              <div className="text-xs text-muted">Dischi fisici OK</div>
              <div className="mt-1 font-mono text-lg font-bold">
                {summary.disks.total - summary.disks.failed}/{summary.disks.total}
              </div>
            </div>
            <div className="rounded-xl border border-line bg-surface-2/50 p-3.5">
              <div className="text-xs text-muted">Array RAID integri</div>
              <div className="mt-1 font-mono text-lg font-bold">
                {summary.raid.ok}/{summary.raid.total}
              </div>
            </div>
            <div className="rounded-xl border border-line bg-surface-2/50 p-3.5">
              <div className="text-xs text-muted">Certificati TLS OK</div>
              <div className="mt-1 font-mono text-lg font-bold">
                {summary.certs?.ok ?? 0}/{summary.certs?.total ?? 0}
              </div>
            </div>
          </div>

          {/* Riepilogo per sede */}
          <div>
            <h2 className="mb-3 text-sm font-bold tracking-wide uppercase">Dettaglio per sede</h2>
            <div className="space-y-3">
              {sites.map((g) => {
                const sh = computeHealthScore(g.servers, thresholds);
                return (
                  <div key={g.name} className="rounded-xl border border-line p-4">
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-bold">{g.name}</span>
                        <StatusBadge status={g.status} />
                      </div>
                      <span className="font-mono text-xs font-semibold text-muted">
                        Salute sede: {sh.score}/100 ({sh.label})
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-line text-muted">
                            <th className="py-1.5 pr-3 font-medium">Server</th>
                            <th className="py-1.5 pr-3 font-medium">Tipo</th>
                            <th className="py-1.5 pr-3 font-medium">Stato</th>
                            <th className="py-1.5 pr-3 font-medium">SLA 30g</th>
                            <th className="py-1.5 pr-3 font-medium">Dischi</th>
                            <th className="py-1.5 font-medium">RAID</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line/60">
                          {g.servers.map((s) => {
                            const hwDrives = (s.hwraid || []).flatMap((h) => h.drives || []);
                            const badDisks =
                              (s.disks || []).filter((d) => diskStatus(d, thresholds) === 'critical').length +
                              hwDrives.filter((d) => hwDriveStatus(d, thresholds) === 'critical').length;
                            const totalD = (s.disks || []).length + hwDrives.length;
                            const hwArr = (s.hwraid || []).flatMap((h) => h.arrays || []);
                            const badR =
                              (s.pools || []).filter((p) => poolStatus(p) !== 'ok').length +
                              hwArr.filter((a) => a.health !== 'ok').length;
                            const totalR = (s.pools || []).length + hwArr.length;
                            return (
                              <tr key={s.id}>
                                <td className="py-2 pr-3 font-semibold">{s.name}</td>
                                <td className="py-2 pr-3 font-mono uppercase">{s.type}</td>
                                <td className="py-2 pr-3">
                                  {s.reachable ? s.version || 'Online' : 'Offline'}
                                </td>
                                <td className="py-2 pr-3 font-mono">
                                  {s.sla?.uptime30d != null ? `${s.sla.uptime30d.toFixed(2)}%` : '—'}
                                </td>
                                <td className="py-2 pr-3 font-mono">
                                  {badDisks ? `${badDisks} guasti / ${totalD}` : `${totalD} OK`}
                                </td>
                                <td className="py-2 font-mono">
                                  {totalR ? (badR ? `${badR} problemi / ${totalR}` : `${totalR} OK`) : '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Certificati TLS & UPS */}
          {(allCerts.length > 0 || allUps.length > 0) && (
            <div className="grid gap-4 sm:grid-cols-2">
              {allCerts.length > 0 && (
                <div className="rounded-xl border border-line p-4">
                  <h2 className="mb-2 text-xs font-bold tracking-wide uppercase">Certificati TLS</h2>
                  <ul className="space-y-1.5 text-xs">
                    {allCerts.map((c, i) => (
                      <li key={i} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          <strong>{c.node}</strong> ({c.site || c.server})
                        </span>
                        <span className="shrink-0 font-mono">
                          {c.days !== null ? (c.days < 0 ? 'SCADUTO' : `${c.days}g`) : '—'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {allUps.length > 0 && (
                <div className="rounded-xl border border-line p-4">
                  <h2 className="mb-2 text-xs font-bold tracking-wide uppercase">
                    Gruppi di continuità (UPS)
                  </h2>
                  <ul className="space-y-1.5 text-xs">
                    {allUps.map((u, i) => (
                      <li key={i} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          <strong>{u.node}</strong> · {u.model || 'UPS'}
                        </span>
                        <span className="shrink-0 font-mono">
                          {u.onBattery ? 'SU BATTERIA' : 'Rete OK'}
                          {typeof u.chargePct === 'number' ? ` · ${u.chargePct}%` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Elenco problemi attivi */}
          <div className="rounded-xl border border-line p-4">
            <h2 className="mb-2.5 text-xs font-bold tracking-wide uppercase">
              Problemi aperti ({activeIssues.length})
            </h2>
            {activeIssues.length ? (
              <ul className="space-y-1.5 text-xs">
                {activeIssues.slice(0, 20).map((i, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="font-mono font-bold uppercase">
                      [{i.severity === 'critical' || i.severity === 'offline' ? 'CRITICO' : 'ATTENZIONE'}]
                    </span>
                    <span>
                      <strong>{i.server}:</strong> {i.message}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="inline-flex items-center gap-2 text-xs text-ok">
                <CheckCircle2 className="h-4 w-4" /> Nessuna anomalia attiva al momento del report.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
