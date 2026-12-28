import { Activity } from 'lucide-react';
import { Card, CardHeader } from './ui.jsx';

const BAR_CLASS = {
  ok: 'bg-ok/85 hover:bg-ok',
  warning: 'bg-warn/85 hover:bg-warn',
  degraded: 'bg-warn hover:bg-warn',
  offline: 'bg-crit hover:bg-crit',
  empty: 'bg-surface-3/70',
};

const STATUS_TEXT = {
  ok: '100% operativo',
  warning: 'Operativo con avvisi',
  degraded: 'Degradato o brevi interruzioni',
  offline: 'Offline / non raggiungibile',
  empty: 'Nessun dato registrato',
};

/**
 * Barra stile Statuspage con lo storico SLA & Uptime degli ultimi 30 giorni (0% carico sugli agent).
 * @param {{ sla: { uptime30d: number | null, uptime90d: number | null, days30: Array<{ day: string, status: string, uptimePct: number | null }> } | null }} props
 */
export function SlaBar({ sla }) {
  if (!sla || !Array.isArray(sla.days30) || sla.days30.length === 0) return null;
  const u30 = sla.uptime30d;
  const u90 = sla.uptime90d;
  const toneText =
    u30 === null ? 'text-muted' : u30 >= 99.5 ? 'text-ok' : u30 >= 98 ? 'text-warn' : 'text-crit';

  return (
    <Card>
      <CardHeader
        icon={Activity}
        title="Affidabilità e Uptime (SLA 30 giorni)"
        subtitle="Calcolato automaticamente sul server centrale, zero carico sui nodi Proxmox"
        right={
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`rounded-full border border-line bg-surface-2 px-2.5 py-1 font-mono font-bold ${toneText}`}
            >
              30g: {u30 !== null ? `${u30.toFixed(2)}%` : 'In raccolta'}
            </span>
            {u90 !== null && (
              <span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 font-mono text-muted">
                90g: {u90.toFixed(2)}%
              </span>
            )}
          </div>
        }
      />
      <div className="space-y-2.5 p-5">
        <div
          className="flex h-8 items-end gap-1"
          role="img"
          aria-label={`Andamento uptime ultimi 30 giorni: ${u30 !== null ? `${u30.toFixed(2)}%` : 'in raccolta'}`}
        >
          {sla.days30.map((d) => {
            const cls = BAR_CLASS[d.status] || BAR_CLASS.empty;
            const tip = `${d.day} · ${STATUS_TEXT[d.status] || d.status}${
              d.uptimePct !== null ? ` (${d.uptimePct}% online)` : ''
            }`;
            return (
              <span
                key={d.day}
                title={tip}
                className={`h-full flex-1 rounded-[4px] transition-opacity ${cls}`}
              />
            );
          })}
        </div>
        <div className="flex items-center justify-between text-[11px] text-faint">
          <span>30 giorni fa</span>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-ok" aria-hidden="true" /> Operativo
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-warn" aria-hidden="true" /> Avvisi
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-crit" aria-hidden="true" /> Offline
            </span>
          </div>
          <span>Oggi</span>
        </div>
      </div>
    </Card>
  );
}
