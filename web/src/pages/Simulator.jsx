import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Database,
  Flame,
  HardDrive,
  HeartPulse,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { useData } from '../data.jsx';
import { Loading } from '../useApi.jsx';
import {
  Card,
  CardHeader,
  Empty,
  PageHeader,
  Panel,
  RingGauge,
  StatusBadge,
  StatusDot,
  ViewSwitch,
  useTitle,
} from '../components/ui.jsx';
import { PulseEcgBoard } from '../components/PulseEcg.jsx';
import {
  analyzeBackup321,
  findFragilePoints,
  simulatableTargets,
  simulateFailures,
} from '../../../shared/resilience.js';
import { fullName } from '../../../shared/servers.js';

export default function Simulator() {
  useTitle('Simulatore guasti & Resilienza');
  const { overview, error } = useData();
  const [tab, setTab] = useState('sim');
  const [selectedServerId, setSelectedServerId] = useState(/** @type {string | null} */ (null));
  const [failedDiskIds, setFailedDiskIds] = useState(/** @type {string[]} */ ([]));
  const [failedNodes, setFailedNodes] = useState(/** @type {string[]} */ ([]));

  const servers = useMemo(() => overview?.servers || [], [overview?.servers]);
  const thresholds = useMemo(() => overview?.thresholds || {}, [overview?.thresholds]);
  const reachableServers = useMemo(() => servers.filter((s) => s.reachable), [servers]);

  const activeServer = useMemo(() => {
    if (selectedServerId) {
      const m = reachableServers.find((s) => s.id === selectedServerId);
      if (m) return m;
    }
    return reachableServers[0] || null;
  }, [selectedServerId, reachableServers]);

  const targets = useMemo(
    () => (activeServer ? simulatableTargets(activeServer) : { nodes: [], disks: [] }),
    [activeServer],
  );

  const result = useMemo(
    () => (activeServer ? simulateFailures(activeServer, { failedDiskIds, failedNodes }, thresholds) : null),
    [activeServer, failedDiskIds, failedNodes, thresholds],
  );

  const fragilePoints = useMemo(() => findFragilePoints(servers, thresholds), [servers, thresholds]);
  const backup321 = useMemo(() => analyzeBackup321(servers, thresholds), [servers, thresholds]);

  if (!overview) return <Loading error={error} />;

  const selectServer = (id) => {
    setSelectedServerId(id);
    setFailedDiskIds([]);
    setFailedNodes([]);
  };

  const toggleDisk = (id) =>
    setFailedDiskIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const toggleNode = (name) =>
    setFailedNodes((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));

  const runFragileScenario = (point) => {
    setTab('sim');
    setSelectedServerId(point.serverId);
    setFailedDiskIds(point.simulateDiskId ? [point.simulateDiskId] : []);
    setFailedNodes(point.simulateNode ? [point.simulateNode] : []);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Zap}
        iconTone="violet"
        title="Simulatore & Resilienza"
        subtitle="Simula guasti reali in totale sicurezza (zero impatto sui server), osserva il battito ECG e verifica lo scudo Backup 3-2-1"
        right={
          <ViewSwitch
            label="Sezione resilienza"
            value={tab}
            onChange={setTab}
            options={[
              { id: 'sim', label: 'Cosa succede se…?', icon: Zap },
              { id: 'ecg', label: 'ECG Live', icon: HeartPulse },
              { id: 'b321', label: 'Scudo 3-2-1', icon: ShieldCheck },
            ]}
          />
        }
      />

      {tab === 'ecg' ? (
        <div key="sim-ecg" className="pp-enter">
          <PulseEcgBoard overview={overview} />
        </div>
      ) : tab === 'b321' ? (
        /* TAB 3: SCUDO BACKUP 3-2-1 ANTI-RANSOMWARE */
        <div key="sim-b321" className="pp-enter space-y-5">
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-accent/35 bg-accent/[0.06] px-4 py-3.5 text-xs text-fg">
            <ShieldCheck className="h-5 w-5 shrink-0 text-accent-text" />
            <span>
              <strong>Regola d'oro 3-2-1 contro guasti e ransomware:</strong> <strong>3 copie</strong> dei
              dati (vivo + backup + replica), su <strong>2 supporti diversi</strong> (storage VM separato
              dallo storage backup), con almeno <strong>1 copia fuori sede / PBS dedicato</strong>.
            </span>
          </div>

          {backup321.length ? (
            <div className="grid gap-5 lg:grid-cols-2">
              {backup321.map((item) => (
                <Card key={item.serverId}>
                  <CardHeader
                    icon={item.status === 'ok' ? ShieldCheck : ShieldAlert}
                    title={item.site ? `${item.site} · ${item.serverName}` : item.serverName}
                    subtitle={
                      item.totalGuests
                        ? `${item.protectedCount}/${item.totalGuests} VM/CT protette (${item.protectedPct}%)`
                        : 'Nessuna VM/CT attiva rilevata'
                    }
                    right={
                      <div className="flex items-center gap-2">
                        <RingGauge
                          value={item.protectedPct}
                          size={40}
                          stroke={3.5}
                          invert
                          warn={99}
                          crit={75}
                        />
                        <StatusBadge
                          status={item.status}
                          label={item.score === 3 ? '3-2-1 OK' : `${item.score}/3 regole`}
                        />
                      </div>
                    }
                  />
                  <div className="space-y-4 p-5 text-xs">
                    {/* 3 pilastri visivi 3 · 2 · 1 */}
                    <div className="grid grid-cols-3 gap-2.5">
                      {[
                        { num: '3', label: 'Copie sicure', ok: item.rules.copies3 },
                        { num: '2', label: 'Supporti distinti', ok: item.rules.media2 },
                        { num: '1', label: 'PBS / Offsite', ok: item.rules.offsite1 },
                      ].map((r) => (
                        <div
                          key={r.num}
                          className={`rounded-xl border p-3 text-center ${
                            r.ok
                              ? 'border-ok/35 bg-ok/[0.06] text-ok'
                              : 'border-warn/40 bg-warn/[0.06] text-warn'
                          }`}
                        >
                          <div className="font-mono text-xl font-black">{r.num}</div>
                          <div className="mt-0.5 text-[11px] font-semibold text-fg">{r.label}</div>
                          <div className="mt-0.5 text-[10px]">{r.ok ? 'Soddisfatta' : 'Da migliorare'}</div>
                        </div>
                      ))}
                    </div>

                    {/* Destinazioni backup */}
                    <div className="flex flex-wrap items-center gap-2 text-muted">
                      <span className="font-semibold text-fg">Destinazioni:</span>
                      {item.backupTargets.length ? (
                        item.backupTargets.map((t) => (
                          <span
                            key={t}
                            className="rounded-md border border-line bg-surface-2 px-2 py-0.5 font-mono text-[11px]"
                          >
                            {t}
                          </span>
                        ))
                      ) : (
                        <span className="text-crit">Nessuno storage backup configurato!</span>
                      )}
                    </div>

                    {/* VM scoperte a rischio */}
                    {item.uncovered.length > 0 ? (
                      <div className="rounded-xl border border-crit/35 bg-crit/[0.05] p-3">
                        <div className="mb-1.5 font-semibold text-crit">
                          {item.uncovered.length}{' '}
                          {item.uncovered.length === 1 ? 'VM/CT scoperta' : 'VM/CT scoperte'} (a rischio
                          perdita definitiva):
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {item.uncovered.slice(0, 8).map((u) => (
                            <span
                              key={u.vmid}
                              className="rounded-full border border-crit/35 bg-surface px-2.5 py-0.5 font-mono text-[11px] text-fg"
                            >
                              {u.type} {u.vmid}
                              {u.name ? ` (${u.name})` : ''} ·{' '}
                              {u.kind === 'nojob'
                                ? 'nessun job'
                                : u.kind === 'none'
                                  ? 'mai salvata'
                                  : 'vecchio'}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-2 text-ok">
                        <CheckCircle2 className="h-4 w-4" /> Tutte le VM/CT hanno un backup aggiornato.
                      </div>
                    )}

                    <div className="pt-1">
                      <Link
                        to={`/servers/${item.serverId}`}
                        className="inline-flex items-center gap-1 font-medium text-accent-text hover:underline"
                      >
                        Apri scheda backup del server <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          ) : (
            <Panel>
              <Empty icon={ShieldCheck} title="Nessun server Proxmox VE monitorato">
                Collega i tuoi server Proxmox VE per verificare automaticamente la regola 3-2-1.
              </Empty>
            </Panel>
          )}
        </div>
      ) : (
        /* TAB 1: SIMULATORE INTERATTIVO "COSA SUCCEDE SE…?" (BLAST RADIUS) */
        <div key="sim-main" className="pp-enter space-y-5">
          {/* Radar automatico dei punti fragili REALI già presenti nella flotta */}
          {fragilePoints.length > 0 && (
            <Card>
              <CardHeader
                icon={Flame}
                title="Punti fragili rilevati adesso (a 1 solo guasto dal disastro)"
                subtitle="ProxPulse ha trovato questi punti senza margine di sicurezza: clicca per simulare subito l'impatto"
              />
              <div className="grid gap-3 p-5 md:grid-cols-2">
                {fragilePoints.map((p) => (
                  <div
                    key={p.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 ${
                      p.severity === 'critical'
                        ? 'border-crit/45 bg-crit/[0.05]'
                        : 'border-warn/45 bg-warn/[0.05]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs font-bold text-fg">
                        <StatusDot status={p.severity} size="h-2 w-2" pulse={p.severity === 'critical'} />
                        <span>{p.title}</span>
                      </div>
                      <p className="mt-1 text-xs text-muted">{p.detail}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => runFragileScenario(p)}
                      className="btn-primary px-3 py-1.5 text-xs"
                    >
                      <Zap className="h-3.5 w-3.5" /> Simula
                    </button>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {activeServer && result ? (
            <div className="space-y-5">
              {/* Scelta server + tasto Reset simulazione */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {reachableServers.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => selectServer(s.id)}
                      className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                        s.id === activeServer.id
                          ? 'border-[#2563eb] bg-[#2563eb] text-white'
                          : 'border-line bg-surface-2 text-muted hover:text-fg'
                      }`}
                    >
                      <StatusDot status={s.status} size="h-2 w-2" pulse={false} />
                      <span>{fullName(s)}</span>
                    </button>
                  ))}
                </div>
                {(failedDiskIds.length > 0 || failedNodes.length > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFailedDiskIds([]);
                      setFailedNodes([]);
                    }}
                    className="btn-ghost py-1.5 text-xs"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Azzera simulazione
                  </button>
                )}
              </div>

              {/* VERDETTO GIGANTE IN TEMPO REALE */}
              <section
                aria-label="Verdetto della simulazione"
                className={`rounded-2xl border p-5 sm:p-6 transition-colors ${
                  result.verdict === 'disaster'
                    ? 'border-crit/60 bg-gradient-to-r from-crit/15 via-surface to-surface shadow-[0_0_32px_-12px_rgb(242_84_73/0.55)]'
                    : result.verdict === 'warning'
                      ? 'border-warn/55 bg-gradient-to-r from-warn/15 via-surface to-surface'
                      : 'border-ok/40 bg-gradient-to-r from-ok/12 via-surface to-surface'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-4">
                    <span
                      className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${
                        result.verdict === 'disaster'
                          ? 'bg-crit/20 text-crit'
                          : result.verdict === 'warning'
                            ? 'bg-warn/20 text-warn'
                            : 'bg-ok/20 text-ok'
                      }`}
                    >
                      {result.verdict === 'disaster' ? (
                        <ShieldAlert className="h-7 w-7" />
                      ) : result.verdict === 'warning' ? (
                        <AlertTriangle className="h-7 w-7" />
                      ) : (
                        <ShieldCheck className="h-7 w-7" />
                      )}
                    </span>
                    <div>
                      <div className="text-[11px] font-bold tracking-wider text-muted uppercase">
                        Simulazione sicura in memoria · {fullName(activeServer)}
                      </div>
                      <h2 className="mt-0.5 text-lg font-extrabold tracking-tight sm:text-xl">
                        {result.headline}
                      </h2>
                      <p className="mt-1 text-sm text-muted">{result.explanation}</p>
                    </div>
                  </div>

                  {/* Riepilogo Quorum + Paracadute Backup */}
                  <div className="flex flex-wrap gap-2.5 text-xs">
                    <div className="rounded-xl border border-line bg-surface/90 px-3.5 py-2.5">
                      <div className="text-[10px] font-semibold uppercase text-faint">Nodi / Quorum</div>
                      <div
                        className={`mt-0.5 font-mono text-sm font-bold ${
                          result.quorum.status === 'lost' || result.quorum.status === 'down'
                            ? 'text-crit'
                            : result.quorum.status === 'edge'
                              ? 'text-warn'
                              : 'text-ok'
                        }`}
                      >
                        {result.quorum.onlineAfter}/{result.quorum.totalNodes} online (min{' '}
                        {result.quorum.quorumNeeded})
                      </div>
                    </div>
                    {activeServer.type === 'pve' && (
                      <div className="rounded-xl border border-line bg-surface/90 px-3.5 py-2.5">
                        <div className="text-[10px] font-semibold uppercase text-faint">
                          Paracadute Backup
                        </div>
                        <div className="mt-0.5 font-mono text-sm font-bold text-fg">
                          {result.guestsAtRisk.latestBackupAgeHours
                            ? `Ultimo ${result.guestsAtRisk.latestBackupAgeHours}h fa`
                            : 'N/D'}
                          {result.guestsAtRisk.uncoveredCount > 0 && (
                            <span className="ml-1.5 text-crit">
                              ({result.guestsAtRisk.uncoveredCount} scoperte!)
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </section>

              {/* Selettore interattivo: clicca Nodi o Dischi per "romperli" nella simulazione */}
              <div className="grid gap-5 lg:grid-cols-2">
                <Card>
                  <CardHeader
                    icon={Cpu}
                    title="1. Simula spegnimento Nodi"
                    subtitle="Clicca un nodo online per simulare che si spenga o perda la rete"
                  />
                  <div className="grid gap-2.5 p-5 sm:grid-cols-2">
                    {targets.nodes.map((n) => {
                      const simDown = failedNodes.includes(n.name);
                      return (
                        <button
                          key={n.id}
                          type="button"
                          disabled={n.alreadyFailed}
                          onClick={() => toggleNode(n.name)}
                          aria-pressed={simDown}
                          className={`flex items-center justify-between gap-2 rounded-xl border p-3 text-left text-xs transition ${
                            n.alreadyFailed
                              ? 'cursor-not-allowed border-crit/35 bg-crit/[0.06] opacity-75'
                              : simDown
                                ? 'border-crit bg-crit/15 ring-2 ring-crit/40'
                                : 'border-line bg-surface-2/50 hover:border-accent/50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-fg">{n.name}</div>
                            <div className="text-[11px] text-muted">
                              {n.alreadyFailed
                                ? 'Già offline realmente'
                                : simDown
                                  ? 'SIMULATO SPENTO'
                                  : 'Online · clicca per spegnere'}
                            </div>
                          </div>
                          <StatusBadge
                            status={n.alreadyFailed || simDown ? 'critical' : 'ok'}
                            label={n.alreadyFailed ? 'OFF' : simDown ? 'SPENTO' : 'ON'}
                          />
                        </button>
                      );
                    })}
                  </div>
                </Card>

                <Card>
                  <CardHeader
                    icon={HardDrive}
                    title="2. Simula rottura Dischi"
                    subtitle="Clicca uno o più dischi sani per vedere se il RAID / ZFS regge"
                  />
                  <div className="grid max-h-[300px] gap-2 overflow-y-auto p-5 sm:grid-cols-2">
                    {targets.disks.map((d) => {
                      const simBroken = failedDiskIds.includes(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          disabled={d.alreadyFailed}
                          onClick={() => toggleDisk(d.id)}
                          aria-pressed={simBroken}
                          className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 text-left text-xs transition ${
                            d.alreadyFailed
                              ? 'cursor-not-allowed border-crit/35 bg-crit/[0.06] opacity-75'
                              : simBroken
                                ? 'border-crit bg-crit/15 ring-2 ring-crit/40'
                                : 'border-line bg-surface-2/50 hover:border-accent/50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-mono font-semibold text-fg">{d.name}</div>
                            <div className="truncate text-[10px] text-muted">
                              {d.alreadyFailed ? 'Già guasto realmente' : d.subtitle}
                            </div>
                          </div>
                          <StatusBadge
                            status={d.alreadyFailed || simBroken ? 'critical' : 'ok'}
                            label={d.alreadyFailed ? 'GUASTO' : simBroken ? 'ROTTO' : 'SANO'}
                          />
                        </button>
                      );
                    })}
                  </div>
                </Card>
              </div>

              {/* Impatto dettagliato su ogni Pool ZFS e Array RAID */}
              {result.impacts.length > 0 && (
                <Card>
                  <CardHeader
                    icon={Database}
                    title="Effetto sui Pool ZFS e Array RAID"
                    subtitle="Calcolato in tempo reale sulla topologia reale del server"
                  />
                  <div className="divide-y divide-line/70">
                    {result.impacts.map((imp, idx) => (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-fg">{imp.name}</span>
                            <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-muted">
                              {imp.kind} · {imp.node}
                            </span>
                          </div>
                          <p className="mt-1 text-muted">{imp.detail}</p>
                        </div>
                        <StatusBadge
                          status={
                            imp.status === 'data_loss'
                              ? 'critical'
                              : imp.status === 'no_redundancy'
                                ? 'warning'
                                : 'ok'
                          }
                          label={
                            imp.status === 'data_loss'
                              ? 'PERDITA DATI'
                              : imp.status === 'no_redundancy'
                                ? '0 RIDONDANZA'
                                : `REGGE (+${imp.remainingTolerance})`
                          }
                        />
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>
          ) : (
            <Panel>
              <Empty icon={Zap} title="Nessun server online da simulare">
                Appena almeno un server è online, potrai testare qualsiasi scenario di guasto in 1 clic.
              </Empty>
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
