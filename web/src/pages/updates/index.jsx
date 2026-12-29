import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  GitCommitHorizontal,
  History,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Terminal,
} from 'lucide-react';
import { api } from '../../api.js';
import { Loading, useApi } from '../../useApi.jsx';
import { Card, CardHeader, MetricStrip, PageHeader, Panel, StatusBadge } from '../../components/ui.jsx';
import { CodeLine } from '../../components/CodeLine.jsx';
import { ago, bytes, dateTime, uptime } from '../../format.js';
import { ProxmoxNodesCard } from './ProxmoxNodesCard.jsx';
import { DiagnosticsCard } from './DiagnosticsCard.jsx';

const TAG_RE = /^[A-Za-z0-9._/-]{1,64}$/;

/** Riga della checklist di sicurezza pre-aggiornamento. */
function CheckRow({ ok, warn = false, title, detail, linkTo = '', linkLabel = '' }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-line bg-surface-2/50 px-4 py-3">
      {ok ? (
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
      ) : warn ? (
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
      ) : (
        <Clock className="mt-0.5 h-4 w-4 shrink-0 text-info" />
      )}
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-fg">{title}</div>
        <p className="mt-0.5 text-xs text-muted">{detail}</p>
      </div>
      {linkTo && (
        <Link
          to={linkTo}
          className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent-text hover:underline"
        >
          {linkLabel} <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      )}
    </div>
  );
}

/**
 * Sezione dedicata esclusivamente agli aggiornamenti del software ProxPulse sulla VPS:
 * stato release GitHub, changelog, checklist pre-aggiornamento, comandi sicuri e cronologia versioni.
 */
export default function Updates() {
  const { data, error, reload } = useApi('/updates');
  const [checking, setChecking] = useState(false);
  const [tag, setTag] = useState('');

  const checkNow = async () => {
    setChecking(true);
    try {
      await api.post('/updates/check', {});
      await reload();
    } finally {
      setChecking(false);
    }
  };

  if (!data) return <Loading error={error} />;

  const { release, history = [], preflight } = data;
  const versionLabel = `v${release.currentVersion}${release.currentCommit ? ` · ${release.currentCommit}` : ''}`;
  const latestLabel = release.latestTag || release.latestCommit || null;
  const cleanTag = tag.trim();
  const validTag = cleanTag && TAG_RE.test(cleanTag);
  const updateCmd = validTag ? `proxpulse-update ${cleanTag}` : release.updateCommand || 'proxpulse-update';

  return (
    <>
      <PageHeader
        icon={Rocket}
        iconTone="blue"
        title="Aggiornamenti"
        subtitle="Versione del server ProxPulse (VPS), changelog e aggiornamento sicuro con rollback automatico"
        right={
          <button type="button" className="btn-primary py-1.5 text-xs" onClick={checkNow} disabled={checking}>
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
            Controlla aggiornamenti
          </button>
        }
      />

      <div className="space-y-5">
        <MetricStrip
          ariaLabel="Stato versioni ProxPulse"
          items={[
            {
              icon: Rocket,
              label: 'Versione VPS',
              value: `v${release.currentVersion}`,
              sub: release.currentCommit ? `commit ${release.currentCommit}` : 'Installazione attiva',
              status: 'ok',
            },
            {
              icon: CheckCircle2,
              label: 'Stato release',
              value: release.updateAvailable ? latestLabel || 'Aggiornamento' : 'Aggiornato',
              sub: release.updateAvailable
                ? `+${release.behindCount || 1} novità disponibili`
                : 'Ultima versione installata',
              status: release.updateAvailable ? 'info' : 'ok',
            },
            {
              icon: ShieldCheck,
              label: 'Agent incluso',
              value: `v${release.agentVersion}`,
              sub:
                preflight.agents.outdatedNodes > 0
                  ? `${preflight.agents.outdatedNodes} nodi da allineare`
                  : `${preflight.agents.totalNodes} nodi allineati`,
              status: preflight.agents.outdatedNodes > 0 ? 'warning' : 'ok',
              to: '/agents',
            },
            {
              icon: Clock,
              label: 'Uptime VPS',
              value: uptime(preflight.uptimeSec),
              sub: preflight.autoBackup.enabled ? 'Backup cifrato attivo' : 'Attiva backup cifrato',
              status: preflight.autoBackup.enabled ? 'ok' : 'warning',
              to: '/backup',
            },
          ]}
        />

        {/* Hero stato versione corrente + pipeline di protezione automatica */}
        <Panel className="relative overflow-hidden p-5">
          <span
            aria-hidden="true"
            className={`absolute inset-x-0 top-0 h-[2px] ${release.updateAvailable ? 'bg-accent' : 'bg-ok'}`}
          />
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Server ProxPulse
                </span>
                <StatusBadge
                  status={release.updateAvailable ? 'info' : 'ok'}
                  label={
                    release.updateAvailable
                      ? `Nuova versione disponibile${latestLabel ? ` (${latestLabel})` : ''}`
                      : 'Aggiornato all’ultima versione'
                  }
                />
                {release.behindCount > 0 && (
                  <span className="rounded-full border border-accent/35 bg-accent/15 px-2.5 py-0.5 text-xs font-medium text-accent-text">
                    +{release.behindCount} {release.behindCount === 1 ? 'commit' : 'commit'}
                  </span>
                )}
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight">{versionLabel}</div>
              <p className="mt-1 text-xs text-muted">
                Agent incluso: <span className="font-mono text-fg">v{release.agentVersion}</span> · Attivo da{' '}
                <span className="text-fg">{uptime(preflight.uptimeSec)}</span>
                {release.checkedAt && !release.demo ? ` · controllato ${ago(release.checkedAt)}` : ''}
              </p>
              {release.checkError && (
                <p className="mt-2 text-xs text-warn">
                  Controllo su GitHub non riuscito: {release.checkError}
                </p>
              )}
            </div>

            {release.latestUrl && (
              <a
                href={release.latestUrl}
                target="_blank"
                rel="noreferrer"
                className="btn-ghost py-1.5 text-xs"
              >
                Apri su GitHub <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>

          {/* Pipeline visiva delle 4 protezioni automatiche di proxpulse-update */}
          <div className="mt-5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['1. Backup cifrato', 'Salva automaticamente sedi e impostazioni prima di partire'],
              ['2. Snapshot Docker', 'Mantiene pronta l’immagine funzionante precedente'],
              ['3. Verifica avvio', 'Attende fino a 60s che ProxPulse risponda davvero'],
              ['4. Rollback automatico', 'Se qualcosa fallisce ripristina la versione precedente'],
            ].map(([title, desc]) => (
              <div key={title} className="rounded-xl border border-line bg-surface-2/60 p-3">
                <div className="text-xs font-semibold text-fg">{title}</div>
                <p className="mt-0.5 text-[11px] leading-snug text-muted">{desc}</p>
              </div>
            ))}
          </div>
        </Panel>

        {/* Comandi sicuri + Checklist pre-aggiornamento */}
        <div className="grid items-start gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader
              icon={Terminal}
              title="Aggiorna la VPS in sicurezza"
              subtitle="Esegui questi comandi via SSH sulla VPS dove gira ProxPulse"
            />
            <div className="space-y-4 p-5">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-fg">
                    {validTag ? `Installa versione ${cleanTag}` : 'Aggiorna all’ultima versione'}
                  </span>
                  <span className="text-faint">Consigliato</span>
                </div>
                <CodeLine code={updateCmd} />
                <p className="text-[11px] text-faint">
                  In alternativa: <span className="font-mono text-muted">{release.fallbackCommand}</span>
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-muted">Solo verifica (sola lettura)</span>
                  <CodeLine code="proxpulse-update --check" />
                </div>
                <div className="space-y-1.5">
                  <span className="flex items-center gap-1 text-xs font-medium text-muted">
                    <RotateCcw className="h-3 w-3" /> Rollback immediato
                  </span>
                  <CodeLine code="proxpulse-update --rollback" />
                </div>
              </div>

              <div className="rounded-xl border border-line bg-surface-2/40 p-3.5">
                <label
                  htmlFor="pp-release-tag"
                  className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted"
                >
                  <Tag className="h-3.5 w-3.5" /> Vuoi installare una release specifica? (opzionale)
                </label>
                <input
                  id="pp-release-tag"
                  className="input font-mono text-xs"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                  placeholder="Es. v1.0.0 — lascia vuoto per l'ultima versione"
                  maxLength={64}
                />
                {cleanTag && !validTag && (
                  <p className="mt-1 text-xs text-warn">
                    Inserisci un nome tag valido senza spazi (es. v1.0.0).
                  </p>
                )}
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader
              icon={ShieldCheck}
              title="Checklist pre-aggiornamento"
              subtitle="Verifica automatica dello stato di sicurezza prima di applicare una release"
            />
            <div className="space-y-3 p-5">
              <CheckRow
                ok={preflight.autoBackup.enabled}
                warn={!preflight.autoBackup.enabled}
                title="Backup automatici cifrati"
                detail={
                  preflight.autoBackup.enabled
                    ? preflight.autoBackup.lastBackupAt
                      ? `Attivi (${preflight.autoBackup.count} file) · ultimo backup ${ago(preflight.autoBackup.lastBackupAt)}`
                      : 'Attivi: verrà creato automaticamente un backup cifrato prima dell’aggiornamento'
                    : 'Non attivi (imposta BACKUP_PASSPHRASE in .env per avere il backup cifrato automatico pre-update)'
                }
                linkTo="/backup"
                linkLabel="Backup"
              />
              <CheckRow
                ok={preflight.offsite.enabled}
                title="Copia di sicurezza fuori dalla VPS"
                detail={
                  preflight.offsite.enabled
                    ? `Attiva (${[preflight.offsite.webdav && 'WebDAV', preflight.offsite.email && 'Email'].filter(Boolean).join(' + ')})`
                    : 'Consigliato: attiva una copia automatica esterna (Hetzner Storage Box, Nextcloud o email)'
                }
                linkTo="/backup"
                linkLabel="Configura"
              />
              <CheckRow
                ok={preflight.agents.outdatedNodes === 0}
                warn={preflight.agents.outdatedNodes > 0}
                title="Allineamento Agent sui nodi Proxmox"
                detail={
                  preflight.agents.outdatedNodes > 0
                    ? `${preflight.agents.outdatedNodes} ${preflight.agents.outdatedNodes === 1 ? 'nodo' : 'nodi'} sotto la versione v${preflight.agents.latest} (${preflight.agents.readyServers} pronti per l'aggiornamento remoto)`
                    : `Tutti i ${preflight.agents.totalNodes} nodi monitorati sono allineati alla v${preflight.agents.latest}`
                }
                linkTo="/agents"
                linkLabel="Vai ad Agent"
              />
              {preflight.vps && (
                <CheckRow
                  ok={!preflight.vps.disk || preflight.vps.disk.status === 'ok'}
                  warn={Boolean(preflight.vps.disk && preflight.vps.disk.status !== 'ok')}
                  title="Salute della VPS centrale (ProxPulse)"
                  detail={`RAM processo: ${bytes(preflight.vps.rssBytes)} · Node ${preflight.vps.nodeVersion}${
                    preflight.vps.disk
                      ? ` · Disco /data: ${preflight.vps.disk.usedPct}% occupato (${bytes(preflight.vps.disk.freeBytes)} liberi)`
                      : ''
                  } · Healthcheck attivo`}
                />
              )}
            </div>
          </Card>
        </div>

        {/* Changelog + Cronologia versioni VPS */}
        <div className="grid items-start gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader
              icon={GitCommitHorizontal}
              title={release.updateAvailable ? 'Novità della nuova versione' : 'Ultime modifiche su GitHub'}
              subtitle="Changelog letto dal repository ufficiale"
            />
            <div className="p-5">
              {release.releaseNotes ? (
                <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-fg/90">
                  {release.releaseNotes}
                </pre>
              ) : release.commits?.length ? (
                <ul className="divide-y divide-line/70">
                  {release.commits.map((c) => (
                    <li key={c.sha} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                      <span className="mt-0.5 shrink-0 rounded-md bg-surface-3 px-2 py-0.5 font-mono text-[11px] font-semibold text-accent-text">
                        {c.sha}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-fg">{c.message}</p>
                        {c.date && <p className="mt-0.5 text-[11px] text-faint">{dateTime(c.date)}</p>}
                      </div>
                      {c.url && (
                        <a
                          href={c.url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Apri commit ${c.sha} su GitHub`}
                          className="shrink-0 text-faint hover:text-accent-text"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">Nessuna nota disponibile.</p>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader
              icon={History}
              title="Cronologia versioni sulla VPS"
              subtitle="Registrata automaticamente ad ogni aggiornamento di ProxPulse"
            />
            <div className="p-5">
              {history.length ? (
                <ul className="divide-y divide-line/70">
                  {history.map((h, idx) => (
                    <li
                      key={`${h.version}-${h.commit || ''}-${h.seenAt}`}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-sm"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono font-semibold text-fg">
                          v{h.version}
                          {h.commit ? ` · ${h.commit}` : ''}
                        </span>
                        <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-muted">
                          agent v{h.agentVersion}
                        </span>
                        {idx === 0 && <StatusBadge status="ok" label="Attuale" />}
                      </div>
                      <span className="text-xs text-muted">{dateTime(h.seenAt)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">Nessuna versione registrata.</p>
              )}
            </div>
          </Card>
        </div>

        {/* Diagnostica live VPS + pacchetto scaricabile 100% sanitizzato */}
        <DiagnosticsCard />

        {/* Aggiornamenti, Kernel e Versioni EOL sui nodi Proxmox VE / PBS */}
        <ProxmoxNodesCard />
      </div>
    </>
  );
}
