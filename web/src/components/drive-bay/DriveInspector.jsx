import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  CircuitBoard,
  ClipboardList,
  Copy,
  Flame,
  HardDrive,
  HelpCircle,
  LifeBuoy,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { RingGauge, StatusBadge } from '../ui.jsx';

/**
 * Pannello laterale "Disco selezionato" con verdetto a semaforo, 3 indicatori visuali,
 * guida 1-2-3 in italiano semplice, seriale copiabile e scheda sostituzione.
 *
 * @param {{
 *   selected: import('./model.js').BayItem | null,
 *   verdict: { tone: string, title: string, detail: string, urgent: boolean } | null,
 *   thresholds: any,
 *   showServerLink: boolean,
 *   copied: boolean,
 *   sheetCopied: boolean,
 *   onCopySerial: (serial: string) => void,
 *   onCopySheet: (disk: import('./model.js').BayItem) => void,
 *   onOpenGuide: (issue: any) => void,
 *   inspectorRef: any,
 * }} props
 */
export function DriveInspector({
  selected,
  verdict,
  thresholds,
  showServerLink,
  copied,
  sheetCopied,
  onCopySerial,
  onCopySheet,
  onOpenGuide,
  inspectorRef,
}) {
  const tempWarn = thresholds?.diskTempWarn ?? 55;
  const tempCrit = thresholds?.diskTempCrit ?? 65;
  const wearWarn = thresholds?.wearoutWarn ?? 20;
  const wearCrit = thresholds?.wearoutCrit ?? 5;

  const tempBarPct =
    selected && typeof selected.tempC === 'number'
      ? Math.max(8, Math.min(100, Math.round((selected.tempC / 75) * 100)))
      : 0;

  return (
    <aside
      ref={inspectorRef}
      className="card sticky top-20 relative overflow-hidden xl:col-span-5"
      aria-label="Disco selezionato"
    >
      <span
        aria-hidden="true"
        className={`absolute inset-x-0 top-0 h-[2px] ${
          verdict?.tone === 'critical' ? 'bg-crit' : verdict?.tone === 'warning' ? 'bg-warn' : 'bg-accent'
        }`}
      />
      {/* Intestazione ispettore */}
      <div className="flex items-center justify-between gap-2 border-b border-line/70 bg-surface-2/50 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-accent/15 text-accent-text">
            <HardDrive className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-bold">Disco selezionato</h2>
            <p className="text-[11px] text-muted">Diagnosi immediata e azioni guidate</p>
          </div>
        </div>
        {selected && (
          <span className="rounded-lg border border-accent/35 bg-accent/10 px-2.5 py-0.5 font-mono text-xs font-bold text-accent-text">
            {selected.slot}
          </span>
        )}
      </div>

      {!selected || !verdict ? (
        <p className="px-5 py-12 text-center text-sm text-muted">
          Clicca su un qualsiasi disco a sinistra per vedere subito cosa sta succedendo, temperatura, errori
          SMART e guida alla sostituzione.
        </p>
      ) : (
        <div key={selected.id} className="pp-enter space-y-4 p-5">
          {/* 1. VERDETTO IMMEDIATO A SEMAFORO: COSA STA SUCCEDENDO */}
          <div
            className={`rounded-2xl border p-4 ${
              verdict.tone === 'critical'
                ? 'border-crit/50 bg-gradient-to-br from-crit/18 via-crit/[0.07] to-surface'
                : verdict.tone === 'warning'
                  ? 'border-warn/45 bg-gradient-to-br from-warn/15 via-warn/[0.05] to-surface'
                  : verdict.tone === 'ok'
                    ? 'border-ok/40 bg-gradient-to-br from-ok/12 via-ok/[0.04] to-surface'
                    : 'border-line bg-surface-2/50'
            }`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${
                  verdict.tone === 'critical'
                    ? 'border-crit/50 bg-crit/20 text-crit'
                    : verdict.tone === 'warning'
                      ? 'border-warn/45 bg-warn/20 text-warn'
                      : verdict.tone === 'ok'
                        ? 'border-ok/40 bg-ok/15 text-ok'
                        : 'border-line bg-surface-3 text-muted'
                }`}
              >
                {verdict.tone === 'critical' ? (
                  <ShieldAlert className="h-5 w-5" />
                ) : verdict.tone === 'warning' ? (
                  <AlertTriangle className="h-5 w-5" />
                ) : verdict.tone === 'ok' ? (
                  <ShieldCheck className="h-5 w-5" />
                ) : (
                  <HelpCircle className="h-5 w-5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-muted">
                  Stato di questo disco
                </div>
                <div
                  className={`mt-0.5 text-base font-bold leading-snug ${
                    verdict.tone === 'critical'
                      ? 'text-crit'
                      : verdict.tone === 'warning'
                        ? 'text-warn'
                        : verdict.tone === 'ok'
                          ? 'text-ok'
                          : 'text-fg'
                  }`}
                >
                  {verdict.title}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-fg/90">{verdict.detail}</p>
              </div>
            </div>
          </div>

          {/* Identità del disco */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-base font-bold leading-snug text-fg">{selected.model}</div>
              <div className="mt-0.5 text-xs text-muted">
                {selected.serverName} · nodo <strong className="text-fg">{selected.node}</strong> ·{' '}
                <span className="font-mono">{selected.size}</span> ({selected.type})
              </div>
            </div>
            <StatusBadge status={selected.status} label={selected.stateLabel} />
          </div>

          {/* 2. TRE INDICATORI VISUALI (SMART · TEMPERATURA · VITA SSD) */}
          <div className="grid grid-cols-3 gap-2">
            {/* SMART */}
            <div className="min-w-0 rounded-xl border border-line bg-surface-2/60 p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">SMART</div>
              <div
                className={`mt-1.5 text-sm font-bold ${
                  selected.status === 'critical'
                    ? 'text-crit'
                    : selected.status === 'warning'
                      ? 'text-warn'
                      : selected.status === 'ok'
                        ? 'text-ok'
                        : 'text-muted'
                }`}
              >
                {selected.stateLabel === 'SMART GUASTO'
                  ? 'GUASTO'
                  : selected.status === 'ok'
                    ? 'OK'
                    : selected.stateLabel}
              </div>
              <div className="mt-1 text-[10px] text-muted">
                {selected.reallocated + selected.pending + selected.uncorrectable + selected.mediaErrors > 0
                  ? `${selected.reallocated + selected.pending + selected.uncorrectable + selected.mediaErrors} errori`
                  : '0 errori'}
              </div>
            </div>

            {/* Temperatura con barra termica */}
            <div className="rounded-xl border border-line bg-surface-2/60 p-3">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-faint">
                <Flame className="h-3 w-3" /> Temp.
              </div>
              <div
                className={`mt-1 font-mono text-base font-bold ${
                  typeof selected.tempC === 'number' && selected.tempC >= tempCrit
                    ? 'text-crit'
                    : typeof selected.tempC === 'number' && selected.tempC >= tempWarn
                      ? 'text-warn'
                      : 'text-fg'
                }`}
              >
                {typeof selected.tempC === 'number' ? `${selected.tempC}°C` : '—'}
              </div>
              {typeof selected.tempC === 'number' ? (
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
                  <div
                    className={`h-full rounded-full ${
                      selected.tempC >= tempCrit
                        ? 'bg-crit'
                        : selected.tempC >= tempWarn
                          ? 'bg-warn'
                          : 'bg-ok'
                    }`}
                    style={{ width: `${tempBarPct}%` }}
                  />
                </div>
              ) : (
                <div className="mt-1 text-[10px] text-faint">Non rilevata</div>
              )}
            </div>

            {/* Vita SSD con anello circolare */}
            <div className="flex flex-col justify-between rounded-xl border border-line bg-surface-2/60 p-3">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">Vita SSD</div>
              {typeof selected.wearout === 'number' ? (
                <div className="mt-1 flex items-center justify-between gap-1">
                  <span
                    className={`font-mono text-base font-bold ${
                      selected.wearout <= wearCrit
                        ? 'text-crit'
                        : selected.wearout <= wearWarn
                          ? 'text-warn'
                          : 'text-ok'
                    }`}
                  >
                    {selected.wearout}%
                  </span>
                  <RingGauge
                    value={selected.wearout}
                    size={30}
                    stroke={3}
                    invert
                    warn={wearWarn}
                    crit={wearCrit}
                  />
                </div>
              ) : (
                <div className="mt-1 text-xs font-medium text-muted">
                  {selected.type === 'HDD' ? 'Meccanico' : '—'}
                </div>
              )}
            </div>
          </div>

          {/* Contatori SMART dettagliati se presenti */}
          {selected.notes && (
            <div className="flex items-start gap-2 rounded-xl border border-warn/40 bg-warn/10 px-3.5 py-2.5 text-xs text-warn">
              <CircuitBoard className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <span className="font-semibold">Dettaglio errori SMART / RAID: </span>
                <span className="text-fg/90">{selected.notes}</span>
              </div>
            </div>
          )}

          {/* 3. MINI-GUIDA "COSA FARE ADESSO" se il disco ha un problema */}
          {(verdict.tone === 'critical' || verdict.tone === 'warning') && (
            <div className="rounded-2xl border border-accent/30 bg-accent/[0.05] p-3.5 text-xs">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="font-bold text-fg">Cosa fare adesso (3 passi semplici)</span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 font-semibold text-accent-text hover:underline"
                  onClick={() =>
                    onOpenGuide({
                      severity: verdict.tone === 'critical' ? 'critical' : 'warning',
                      category: 'disk',
                      server: selected.serverName,
                      node: selected.node,
                      target: selected.slot,
                      message: `${verdict.title}: ${selected.slot} (${selected.model}${selected.serial ? `, S/N ${selected.serial}` : ''})`,
                    })
                  }
                >
                  <LifeBuoy className="h-3.5 w-3.5" /> Guida completa
                </button>
              </div>
              <ol className="space-y-1.5 text-fg/90">
                <li className="flex items-start gap-2">
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent-2 text-[10px] font-bold text-white">
                    1
                  </span>
                  <span>
                    Verifica che i backup siano aggiornati e controlla l'array{' '}
                    <strong className="font-mono text-fg">{selected.array}</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent-2 text-[10px] font-bold text-white">
                    2
                  </span>
                  <span>
                    Copia la <strong>scheda tecnica qui sotto</strong> (contiene già modello e seriale) per il
                    ricambio.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent-2 text-[10px] font-bold text-white">
                    3
                  </span>
                  <span>
                    Sostituisci il disco in <strong className="font-mono">{selected.slot}</strong> su{' '}
                    <strong>{selected.node}</strong>: ProxPulse rileva il cambio e registra l'evento.
                  </span>
                </li>
              </ol>
            </div>
          )}

          {/* 4. SERIALE COPIABILE IN EVIDENZA */}
          {selected.serial && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/80 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                  Numero di serie (S/N)
                </div>
                <div className="truncate font-mono text-sm font-bold text-fg">{selected.serial}</div>
              </div>
              <button
                type="button"
                className="btn-ghost shrink-0 px-2.5 py-1.5 text-xs"
                onClick={() => onCopySerial(selected.serial)}
              >
                {copied ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copiato' : 'Copia'}
              </button>
            </div>
          )}

          {/* 5. SCHEDA DATI HARDWARE COMPATTA */}
          <dl className="grid grid-cols-2 gap-2 text-xs">
            {[
              ['Posizione', selected.slot],
              ['Array / Utilizzo', selected.array],
              ['Capacità · Tipo', `${selected.size} · ${selected.type}`],
              [
                'Sorgente',
                selected.source === 'hwraid' ? `Controller (${selected.controller})` : 'Proxmox SMART',
              ],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl border border-line bg-surface-2/40 px-3 py-2">
                <dt className="text-[10px] uppercase tracking-wider text-faint">{k}</dt>
                <dd className="mt-0.5 truncate font-mono font-medium text-fg">{v}</dd>
              </div>
            ))}
          </dl>

          {/* Azioni finali */}
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              className={`${verdict.tone === 'critical' || verdict.tone === 'warning' ? 'btn-primary' : 'btn-ghost'} w-full text-xs`}
              onClick={() => onCopySheet(selected)}
            >
              {sheetCopied ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-ok" /> Scheda copiata! Pronta per WhatsApp o email
                </>
              ) : (
                <>
                  <ClipboardList className="h-3.5 w-3.5" /> Copia scheda sostituzione per tecnico
                </>
              )}
            </button>

            {showServerLink && (
              <Link to={`/servers/${selected.serverId}`} className="btn-ghost w-full text-xs">
                Apri pagina del server <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
