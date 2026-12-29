import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Database, Search, Server, Thermometer } from 'lucide-react';
import { Bar, Segmented, StatusBadge, StatusDot } from './ui.jsx';
import { IssueRunbookModal } from './IssueRunbookModal.jsx';
import { notifyToast } from '../toast.jsx';
import { buildDriveBayModel, buildReplacementSheet, describeDiskVerdict } from './drive-bay/model.js';
import { DriveInspector } from './drive-bay/DriveInspector.jsx';

/**
 * Mappa fisica dei bay dischi per nodo, ordinata per priorità di guasto, con strip RAID integrata,
 * filtri rapidi e pannello laterale "Disco selezionato" con verdetto chiaro e guida 1-2-3.
 *
 * @param {{ servers: any[], thresholds: any, showServerLink?: boolean }} props
 */
export function DriveBayView({ servers, thresholds, showServerLink = true }) {
  const [selectedId, setSelectedId] = useState(/** @type {string | null} */ (null));
  const [bayFilter, setBayFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const [sheetCopied, setSheetCopied] = useState(false);
  const [guideIssue, setGuideIssue] = useState(/** @type {any | null} */ (null));
  const inspectorRef = useRef(/** @type {HTMLElement | null} */ (null));

  const { chassisList, byId, firstIssueId, arrayRisks, counts } = useMemo(
    () => buildDriveBayModel(servers, thresholds),
    [servers, thresholds],
  );

  const tempWarn = thresholds?.diskTempWarn ?? 55;
  const tempCrit = thresholds?.diskTempCrit ?? 65;
  const wearWarn = thresholds?.wearoutWarn ?? 20;
  const wearCrit = thresholds?.wearoutCrit ?? 5;

  const needle = search.trim().toLowerCase();
  const visibleChassis = useMemo(() => {
    return chassisList
      .map((ch) => {
        const bays = ch.bays.filter((b) => {
          const isProb =
            b.status === 'critical' || b.status === 'warning' || (b.radar && b.radar.level !== 'ok');
          const isStress =
            (typeof b.tempC === 'number' && b.tempC >= tempWarn) ||
            (typeof b.wearout === 'number' && b.wearout <= wearWarn);
          if (bayFilter === 'problems' && !isProb) return false;
          if (bayFilter === 'stress' && !isStress) return false;
          if (bayFilter === 'ok' && (b.status !== 'ok' || isProb)) return false;
          if (needle) {
            const hay = `${b.slot} ${b.model} ${b.serial} ${b.node} ${b.serverName} ${b.array}`.toLowerCase();
            if (!hay.includes(needle)) return false;
          }
          return true;
        });
        return { ...ch, bays };
      })
      .filter((ch) => ch.bays.length > 0);
  }, [chassisList, bayFilter, needle, tempWarn, wearWarn]);

  const activeId = selectedId && byId.has(selectedId) ? selectedId : firstIssueId;
  const selected = activeId ? byId.get(activeId) || null : null;
  const verdict = selected ? describeDiskVerdict(selected, thresholds) : null;

  const pickDisk = (id) => {
    setSelectedId(id);
    setCopied(false);
    setSheetCopied(false);
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      setTimeout(() => {
        inspectorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 40);
    }
  };

  const copySerial = async (serial) => {
    try {
      await navigator.clipboard.writeText(serial);
      setCopied(true);
      notifyToast(`Seriale ${serial} copiato negli appunti`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  };

  const copySheet = async (disk) => {
    try {
      await navigator.clipboard.writeText(buildReplacementSheet(disk));
      setSheetCopied(true);
      notifyToast('Scheda sostituzione disco copiata per il tecnico');
      setTimeout(() => setSheetCopied(false), 2200);
    } catch {
      /* ignore */
    }
  };

  if (!chassisList.length) {
    return (
      <div className="card p-10 text-center text-sm text-muted">
        Nessun disco fisico rilevato sui server collegati.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Unica fascia compatta di rischio RAID (non schiaccia i Drive Bay verso il basso!) */}
      {arrayRisks.length > 0 && (
        <div
          role="region"
          aria-label="Rischi array RAID"
          className="card relative overflow-hidden px-4 py-3 text-xs"
        >
          <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-crit" />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pl-2">
            <span className="inline-flex shrink-0 items-center gap-1.5 font-bold text-crit">
              <AlertTriangle className="h-4 w-4" />
              {arrayRisks.length === 1
                ? 'Rischio array RAID:'
                : `${arrayRisks.length} array RAID senza ridondanza:`}
            </span>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              {arrayRisks.map((r) => (
                <span
                  key={`${r.serverId}:${r.id}`}
                  title={r.message}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-crit/35 bg-crit/[0.08] px-2.5 py-1 text-[11px] text-fg"
                >
                  <span className="font-mono font-semibold text-crit">{r.kind}</span>
                  <span className="truncate">{r.message}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Barra di filtro e ricerca leggera */}
      {counts.total > 2 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <Segmented
            label="Filtra bay dischi"
            className="flex-wrap"
            value={bayFilter}
            onChange={setBayFilter}
            options={[
              ['all', `Tutti (${counts.total})`],
              ['problems', `Con problemi (${counts.problems})`],
              ['stress', `Caldi / Usurati (${counts.stress})`],
              ['ok', `Sani (${counts.ok})`],
            ]}
          />
          <div className="relative w-full sm:w-60">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cerca slot, modello, seriale…"
              aria-label="Cerca tra i bay dischi"
              className="input w-full rounded-full py-1.5 pl-8 text-xs"
            />
          </div>
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-12">
        {/* Mappa fisica dei bay per nodo (7 colonne su desktop) */}
        <div className="space-y-4 xl:col-span-7">
          {visibleChassis.length === 0 && (
            <div className="card p-8 text-center text-sm text-muted">
              Nessun disco corrisponde al filtro selezionato.
            </div>
          )}

          {visibleChassis.map((ch) => {
            const crit = ch.bays.filter((b) => b.status === 'critical').length;
            const warn = ch.bays.filter((b) => b.status === 'warning').length;
            return (
              <section
                key={ch.key}
                aria-label={`Chassis nodo ${ch.node}`}
                className="card relative overflow-hidden"
              >
                <span
                  aria-hidden="true"
                  className={`absolute inset-x-0 top-0 h-[2px] ${
                    crit > 0 ? 'bg-crit' : warn > 0 ? 'bg-warn' : 'bg-ok/75'
                  }`}
                />
                <div className="space-y-2 border-b border-line/70 bg-surface px-5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl ${
                          crit > 0
                            ? 'bg-crit/12 text-crit'
                            : warn > 0
                              ? 'bg-warn/12 text-warn'
                              : 'bg-accent/12 text-accent-text'
                        }`}
                      >
                        <Server className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="truncate text-sm font-bold">Nodo {ch.node}</h2>
                          {servers.length > 1 && (
                            <span className="truncate text-xs text-muted">· {ch.serverName}</span>
                          )}
                        </div>
                        {ch.controllers.length > 0 && (
                          <p className="truncate text-xs text-faint">{ch.controllers.join(' · ')}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-muted">
                        {ch.bays.length} dischi
                      </span>
                      {crit > 0 && <StatusBadge status="critical" label={`${crit} guasti`} />}
                      {warn > 0 && <StatusBadge status="warning" label={`${warn} attenzione`} />}
                      {!crit && !warn && <StatusBadge status="ok" label="Tutti sani" />}
                    </div>
                  </div>

                  {/* Strip visuale degli array RAID / ZFS di questo nodo */}
                  {ch.raids.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-faint">
                        <Database className="h-3 w-3" /> RAID:
                      </span>
                      {ch.raids.map((r) => (
                        <span
                          key={r.kind + r.name}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 font-mono text-[11px] ${
                            r.status === 'critical'
                              ? 'border-crit/40 bg-crit/10 font-semibold text-crit'
                              : r.status === 'warning'
                                ? 'border-warn/40 bg-warn/10 font-semibold text-warn'
                                : 'border-line/70 bg-surface-2/80 text-muted'
                          }`}
                        >
                          <StatusDot status={r.status} size="h-1.5 w-1.5" pulse={r.status === 'critical'} />
                          <span>
                            {r.kind} {r.name} · {r.label}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Frontale rack con slot hot-swap realistici e maniglia laterale */}
                <div className="topo-canvas p-3.5 sm:p-4">
                  <div className="rounded-2xl border border-line/80 bg-surface/75 p-3 shadow-inner backdrop-blur-sm">
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                      <span>Drive Bay Frontale</span>
                      <span className="font-mono text-accent-text/90">Clicca un bay per ispezionare →</span>
                    </div>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {ch.bays.map((b) => {
                        const isSelected = activeId === b.id;
                        const isCrit = b.status === 'critical' || b.radar?.level === 'urgent';
                        const isWarn =
                          !isCrit &&
                          (b.status === 'warning' || b.radar?.level === 'soon' || b.radar?.level === 'watch');
                        const worn = typeof b.wearout === 'number' ? 100 - b.wearout : null;
                        return (
                          <button
                            key={b.id}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => pickDisk(b.id)}
                            className={`group relative flex flex-col gap-2 overflow-hidden rounded-xl border py-3 pl-4 pr-3 text-left transition-all duration-200 ${
                              isSelected
                                ? 'border-[#3b82f6] bg-accent/[0.11] ring-2 ring-[#3b82f6]/40 shadow-[0_0_28px_-6px_rgb(59_130_246/0.75)]'
                                : isCrit
                                  ? 'border-crit/45 bg-crit/[0.05] hover:-translate-y-0.5 hover:border-crit'
                                  : isWarn
                                    ? 'border-warn/40 bg-warn/[0.04] hover:-translate-y-0.5 hover:border-warn'
                                    : 'border-line/80 bg-surface/95 hover:-translate-y-0.5 hover:border-line-strong hover:bg-surface-2/80'
                            }`}
                          >
                            {/* Linguetta metallica sinistra stile caddy hot-swap enterprise */}
                            <span
                              aria-hidden="true"
                              className={`absolute inset-y-2 left-1.5 w-1 rounded-full transition-colors ${
                                isSelected
                                  ? 'bg-[#3b82f6]'
                                  : isCrit
                                    ? 'bg-crit'
                                    : isWarn
                                      ? 'bg-warn'
                                      : 'bg-ok/75'
                              }`}
                            />

                            {/* Intestazione bay: LED + Slot + Badge SELEZIONATO o Tipo */}
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-2 font-mono text-xs font-bold text-fg">
                                <StatusDot status={b.status} size="h-2.5 w-2.5" pulse={isCrit} />
                                {b.slot}
                              </span>
                              <div className="flex items-center gap-1.5">
                                {isSelected && (
                                  <span className="rounded-full bg-[#2563eb] px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white">
                                    Selezionato
                                  </span>
                                )}
                                <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted">
                                  {b.type}
                                </span>
                              </div>
                            </div>

                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-fg">{b.model}</div>
                              <div className="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-faint">
                                <span className="truncate font-mono">
                                  {b.serial ? `S/N ${b.serial}` : b.array}
                                </span>
                                <span className="shrink-0 font-mono text-muted">{b.size}</span>
                              </div>
                            </div>

                            {/* Stato sintetico chiaro + Temperatura */}
                            <div className="mt-auto flex items-center justify-between gap-2 border-t border-line/60 pt-2 text-[11px]">
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  isCrit
                                    ? 'text-crit'
                                    : isWarn
                                      ? 'text-warn'
                                      : b.status === 'pending'
                                        ? 'text-muted'
                                        : 'text-ok'
                                }`}
                              >
                                {isCrit
                                  ? (b.radar?.deltaBad ?? 0) > 0
                                    ? `GUASTO (+${b.radar?.deltaBad} SMART)`
                                    : b.stateLabel
                                  : isWarn
                                    ? b.radar?.label || 'Attenzione'
                                    : b.status === 'pending'
                                      ? 'N/D'
                                      : 'Sano'}
                              </span>
                              <div className="flex items-center gap-2">
                                {typeof b.tempC === 'number' && (
                                  <span
                                    className={`inline-flex items-center gap-0.5 font-mono ${
                                      b.tempC >= tempCrit
                                        ? 'font-bold text-crit'
                                        : b.tempC >= tempWarn
                                          ? 'font-bold text-warn'
                                          : 'text-muted'
                                    }`}
                                  >
                                    <Thermometer className="h-3 w-3" />
                                    {b.tempC}°C
                                  </span>
                                )}
                                {typeof b.wearout === 'number' && (
                                  <span
                                    className={`font-mono ${
                                      b.wearout <= wearCrit
                                        ? 'font-bold text-crit'
                                        : b.wearout <= wearWarn
                                          ? 'font-bold text-warn'
                                          : 'text-muted'
                                    }`}
                                  >
                                    SSD {b.wearout}%
                                  </span>
                                )}
                              </div>
                            </div>

                            {worn !== null && (
                              <Bar value={worn} warn={100 - wearWarn} crit={100 - wearCrit} />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>
            );
          })}
        </div>

        <DriveInspector
          selected={selected}
          verdict={verdict}
          thresholds={thresholds}
          showServerLink={showServerLink}
          copied={copied}
          sheetCopied={sheetCopied}
          onCopySerial={copySerial}
          onCopySheet={copySheet}
          onOpenGuide={setGuideIssue}
          inspectorRef={inspectorRef}
        />
      </div>

      <IssueRunbookModal
        key={guideIssue ? guideIssue.message : 'none'}
        issue={guideIssue}
        onClose={() => setGuideIssue(null)}
      />
    </div>
  );
}
