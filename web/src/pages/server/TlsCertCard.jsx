import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ShieldCheck,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Terminal,
  RefreshCw,
  CheckCircle2,
  ArrowUpRight,
  Check,
  ExternalLink,
  Calendar,
} from 'lucide-react';
import { Card, CardHeader, StatusBadge, StatusDot } from '../../components/ui.jsx';
import { CodeLine } from '../../components/CodeLine.jsx';
import { certDaysLeft, certStatus } from '../../../../shared/health.js';
import { dateTime } from '../../format.js';

const KIND_LABEL = {
  acme: "Let's Encrypt / ACME",
  'self-signed': 'Self-signed Proxmox',
  custom: 'Certificato custom',
};

/** Estrae un nome leggibile dall'emittente X.509 (es. "Let's Encrypt (R11)" o "Proxmox Virtual Environment"). */
function formatIssuer(raw) {
  if (!raw) return 'Non indicato';
  const org = raw.match(/(?:^|[/,]\s*)O\s*=\s*([^/,]+)/)?.[1]?.trim();
  const cn = raw.match(/(?:^|[/,]\s*)CN\s*=\s*([^/,]+)/)?.[1]?.trim();
  if (org && cn && org !== cn) return `${org} (${cn})`;
  return org || cn || raw;
}

/** Calcola la percentuale residua di vita del certificato (0..100) per anello e timeline visuale. */
function lifespanPct(cert, days) {
  if (days === null || days <= 0) return 0;
  if (cert.notBefore && cert.notAfter && cert.notAfter > cert.notBefore) {
    const totalDays = (cert.notAfter - cert.notBefore) / 86400;
    if (totalDays > 0) return Math.max(4, Math.min(100, Math.round((days / totalDays) * 100)));
  }
  const ref = cert.kind === 'acme' ? 90 : 365;
  return Math.max(4, Math.min(100, Math.round((days / ref) * 100)));
}

/** Anello countdown circolare con i giorni residui ben evidenti al centro. */
function CertCountdownRing({ days, pct, status }) {
  const size = 62;
  const stroke = 5;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = c * (1 - Math.max(0, Math.min(100, pct)) / 100);
  const strokeColor =
    status === 'critical'
      ? 'var(--color-crit)'
      : status === 'warning'
        ? 'var(--color-warn)'
        : 'var(--color-ok)';
  const textColor = status === 'critical' ? 'text-crit' : status === 'warning' ? 'text-warn' : 'text-ok';
  const label = days === null ? '—' : days < 0 ? 'SCAD' : `${days}g`;

  return (
    <div
      className="relative grid shrink-0 place-items-center"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--color-surface-3)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={dash}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className={`font-mono text-sm font-extrabold tabular-nums ${textColor}`}>{label}</span>
        {days !== null && days >= 0 && (
          <span className="mt-0.5 text-[9px] font-semibold uppercase tracking-wider text-faint">residui</span>
        )}
      </div>
    </div>
  );
}

/**
 * Costruisce i passi numerati 1-2-3 pronti all'uso per rinnovare il certificato senza rischi.
 * In modalità agent accoda `&& proxpulse-agent test` così con un solo copia-incolla il pannello
 * diventa verde da solo in 3 secondi.
 */
function buildSteps(serverType, serverMode, cert) {
  const isPbs = serverType === 'pbs';
  const syncSuffix = serverMode === 'agent' ? ' && proxpulse-agent test' : '';

  if (cert.kind === 'acme') {
    const cmd = isPbs
      ? `proxmox-backup-manager acme cert renew --force${syncSuffix}`
      : `pvenode acme cert renew --force${syncSuffix}`;
    return {
      intro:
        'Questo certificato Let’s Encrypt di norma si rinnova da solo. Se è sotto i 30 giorni il rinnovo automatico ha avuto un intoppo: segui i passi qui sotto.',
      steps: [
        {
          title: isPbs
            ? 'Apri la Shell del tuo Proxmox Backup Server'
            : `Apri la Shell del nodo ${cert.node} in Proxmox`,
          desc: isPbs
            ? 'Accedi alla pagina web di Proxmox Backup Server e clicca su "Shell" nel menu a sinistra (oppure collegati via SSH).'
            : `Accedi alla pagina web di Proxmox, clicca su "${cert.node}" a sinistra e poi su "Shell" in alto a destra (in alternativa puoi fare: System → Certificates → Order Certificates Now).`,
        },
        {
          title: 'Copia questo comando, incollalo nella Shell e premi Invio',
          desc:
            serverMode === 'agent'
              ? 'Rinnova subito il certificato e avvisa automaticamente ProxPulse al termine.'
              : 'Rinnova subito il certificato e ricarica la pagina web di Proxmox.',
          code: cmd,
        },
      ],
      warning: null,
    };
  }

  if (cert.kind === 'self-signed') {
    if (isPbs) {
      return {
        intro:
          'Questo Proxmox Backup Server usa il certificato standard interno (self-signed). Puoi rinnovarlo in meno di 1 minuto seguendo questi passi in ordine.',
        steps: [
          {
            title: 'Apri la Shell del Proxmox Backup Server',
            desc: 'Accedi alla pagina web di Proxmox Backup Server e clicca su "Shell" nel menu a sinistra.',
          },
          {
            title: 'Incolla questo comando nella Shell e premi Invio',
            desc:
              serverMode === 'agent'
                ? 'Rigenera il certificato TLS del PBS, ricarica il proxy web e aggiorna subito ProxPulse.'
                : 'Rigenera il certificato TLS del PBS e ricarica il proxy web senza toccare i backup.',
            code: `proxmox-backup-manager cert update --force && systemctl reload proxmox-backup-proxy${syncSuffix}`,
          },
          {
            title: 'Copia il nuovo Fingerprint per i tuoi server Proxmox VE',
            desc: 'Sempre nella stessa Shell incolla il comando qui sotto: stampa una riga con il nuovo codice "Fingerprint" (es. AA:BB:CC:...).',
            code: 'proxmox-backup-manager cert info | grep Fingerprint',
          },
        ],
        warning: {
          title: 'Passaggio obbligatorio per non fermare i backup notturni',
          text: 'Su ogni server Proxmox VE che salva i backup su questo PBS apri Datacenter → Storage → clicca sullo storage PBS → Edit → incolla il nuovo Fingerprint → premi OK. (Se in futuro attivi Let’s Encrypt / ACME su PBS, non dovrai mai più cambiare fingerprint!)',
        },
      };
    }

    return {
      intro:
        'Questo nodo usa il certificato standard di Proxmox. Di solito si rigenera da solo sotto i 14 giorni, ma puoi rinnovarlo subito in 10 secondi.',
      steps: [
        {
          title: `Apri la Shell del nodo ${cert.node} in Proxmox`,
          desc: `Accedi alla pagina web di Proxmox, clicca su "${cert.node}" a sinistra e poi su "Shell" in alto a destra.`,
        },
        {
          title: 'Copia questo comando, incollalo nella Shell e premi Invio',
          desc:
            serverMode === 'agent'
              ? 'Rigenera il certificato, ricarica il pannello web e invia subito la nuova scadenza a ProxPulse.'
              : 'Rigenera il certificato e ricarica il pannello web di Proxmox.',
          code: `pvecm updatecerts --force && systemctl reload pveproxy${syncSuffix}`,
        },
      ],
      warning: null,
    };
  }

  return {
    intro:
      'Questo nodo usa un certificato aziendale/personalizzato. Il rinnovo si fa direttamente dalla GUI web:',
    steps: [
      {
        title: isPbs
          ? 'Apri la sezione Certificati in Proxmox Backup Server'
          : `Apri la sezione Certificati del nodo ${cert.node}`,
        desc: isPbs
          ? 'Vai su Configuration → Certificates → clicca "Upload Custom Certificate".'
          : `Vai su ${cert.node} → System → Certificates → clicca "Upload Custom Certificate".`,
      },
      {
        title: 'Carica i nuovi file del certificato e salva',
        desc: 'Inserisci la chiave privata (.key) e la catena del certificato (.pem), poi clicca "Upload". Proxmox applica il certificato automaticamente.',
      },
    ],
    warning: isPbs
      ? {
          title: 'Controlla il Fingerprint sui Proxmox VE',
          text: 'Se i server Proxmox VE si collegano a questo PBS usando un Fingerprint fisso nello storage, aggiornalo dopo il caricamento.',
        }
      : null,
  };
}

export function CertRow({
  cert,
  serverType,
  serverMode,
  thresholds,
  onRefresh,
  refreshing,
  serverLabel = '',
  serverLink = '',
  serverGuiUrl = '',
  defaultOpen = undefined,
}) {
  const status = certStatus(cert, thresholds);
  const days = certDaysLeft(cert);
  const needsAction = status === 'warning' || status === 'critical';
  const [open, setOpen] = useState(defaultOpen ?? needsAction);
  const [doneSteps, setDoneSteps] = useState(/** @type {Record<number, boolean>} */ ({}));
  const guide = buildSteps(serverType, serverMode, cert);
  const issuedLabel = cert.notBefore ? dateTime(cert.notBefore).split(',')[0] : null;
  const expiresLabel = cert.notAfter ? dateTime(cert.notAfter).split(',')[0] : '—';
  const remPct = lifespanPct(cert, days);

  const toggleStep = (idx) => setDoneSteps((prev) => ({ ...prev, [idx]: !prev[idx] }));
  const totalCheckable = guide.steps.length;
  const doneCount = Object.values(doneSteps).filter(Boolean).length;

  const badgeLabel =
    days !== null && days < 0
      ? `Scaduto da ${Math.abs(days)}g`
      : status === 'critical' || status === 'warning'
        ? `Scade tra ${days}g`
        : `Valido · ${days}g`;

  const plainVerdict =
    days !== null && days < 0
      ? 'Certificato scaduto! Rinnova subito per ripristinare HTTPS.'
      : status === 'critical'
        ? 'Urgente · Rinnova oggi (operazione sicura, 0 downtime).'
        : status === 'warning'
          ? 'In scadenza a breve · Rinnova in 30 secondi con la guida qui sotto.'
          : 'Certificato valido e sicuro · nessuna azione richiesta.';

  return (
    <div
      className={`overflow-hidden rounded-2xl border transition-colors ${
        status === 'critical'
          ? 'border-crit/50 bg-gradient-to-br from-crit/[0.08] via-surface to-surface'
          : status === 'warning'
            ? 'border-warn/45 bg-gradient-to-br from-warn/[0.07] via-surface to-surface'
            : 'border-line bg-surface-2/40'
      }`}
    >
      <div className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-4">
          {/* Anello countdown visuale */}
          <CertCountdownRing days={days} pct={remPct} status={status} />

          {/* Dettagli principali e verdetto */}
          <div className="min-w-0 flex-1">
            {serverLabel && (
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                {serverLink ? (
                  <Link
                    to={serverLink}
                    className="inline-flex items-center gap-1 font-semibold text-accent-text hover:underline"
                  >
                    <span>{serverLabel}</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </Link>
                ) : (
                  <span className="font-medium text-muted">{serverLabel}</span>
                )}
                <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-muted">
                  {serverType}
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <StatusDot status={status} size="h-2.5 w-2.5" pulse={status === 'critical'} />
              <span className="text-base font-bold text-fg">{cert.node}</span>
              <span className="rounded-md bg-surface-3 px-2 py-0.5 font-mono text-[11px] text-muted">
                {cert.filename}
              </span>
              <span className="rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-[11px] font-medium text-muted">
                {KIND_LABEL[cert.kind] || cert.kind}
              </span>
              <StatusBadge status={status} label={badgeLabel} />
            </div>

            <p
              className={`mt-1.5 text-xs font-medium ${
                status === 'critical' ? 'text-crit' : status === 'warning' ? 'text-warn' : 'text-ok'
              }`}
            >
              {plainVerdict}
            </p>

            {/* Barra visuale ciclo di vita del certificato */}
            <div className="mt-3 max-w-xl">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3 w-3 text-faint" />
                  {issuedLabel ? `Emesso ${issuedLabel}` : `Emittente: ${formatIssuer(cert.issuer)}`}
                </span>
                <span>
                  Scadenza: <strong className="text-fg">{expiresLabel}</strong>
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-surface-3">
                <div
                  className={`h-full rounded-full transition-all ${
                    status === 'critical' ? 'bg-crit' : status === 'warning' ? 'bg-warn' : 'bg-ok'
                  }`}
                  style={{ width: `${remPct}%` }}
                />
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-faint">
                <span>Emittente: {formatIssuer(cert.issuer)}</span>
                {cert.san?.length > 0 && (
                  <span className="font-mono">
                    {cert.san.slice(0, 2).join(', ')}
                    {cert.san.length > 2 ? ` +${cert.san.length - 2}` : ''}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Pulsante guida rinnovo ben evidente */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              className={needsAction ? 'btn-primary px-3.5 py-2 text-xs' : 'btn-ghost px-3 py-1.5 text-xs'}
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
            >
              <Terminal className="h-3.5 w-3.5" />
              {open ? 'Nascondi guida' : needsAction ? 'Rinnova in 3 passi' : 'Guida al rinnovo'}
              {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Stepper visuale interattivo 1-2-3 */}
      {open && (
        <div className="space-y-4 border-t border-line/80 bg-surface/65 p-4 text-xs sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ok/35 bg-ok/[0.07] px-3.5 py-2.5 text-fg">
            <span className="inline-flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-ok" />
              Operazione sicura: nessuna VM o container verrà spento o riavviato.
            </span>
            <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 font-mono text-[11px] text-muted">
              Progresso: {doneCount}/{totalCheckable}
            </span>
          </div>

          <p className="leading-relaxed text-muted">{guide.intro}</p>

          <ol className="space-y-3">
            {guide.steps.map((step, idx) => {
              const checked = Boolean(doneSteps[idx]);
              return (
                <li
                  key={idx}
                  className={`flex min-w-0 items-start gap-3 overflow-hidden rounded-2xl border p-4 transition-colors ${
                    checked ? 'border-ok/40 bg-ok/[0.05]' : 'border-line bg-surface-2/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleStep(idx)}
                    aria-pressed={checked}
                    aria-label={`Segna passo ${idx + 1} come fatto`}
                    className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold transition ${
                      checked
                        ? 'bg-ok text-bg'
                        : 'bg-gradient-to-br from-[#2563eb] to-[#1d4ed8] text-white hover:brightness-110'
                    }`}
                  >
                    {checked ? <Check className="h-4 w-4" /> : idx + 1}
                  </button>
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-accent-text">
                          Passo {idx + 1}
                        </div>
                        <div
                          className={`mt-0.5 text-sm font-semibold ${
                            checked ? 'text-muted line-through' : 'text-fg'
                          }`}
                        >
                          {step.title}
                        </div>
                        <p className="mt-0.5 leading-relaxed text-muted">{step.desc}</p>
                      </div>
                      {idx === 0 && serverGuiUrl && (
                        <a
                          href={serverGuiUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="btn-ghost border-accent/40 px-2.5 py-1.5 text-xs text-accent-text"
                        >
                          <ExternalLink className="h-3.5 w-3.5" /> Apri GUI Proxmox
                        </a>
                      )}
                    </div>
                    {step.code && <CodeLine code={step.code} />}
                  </div>
                </li>
              );
            })}

            {guide.warning && (
              <li className="flex items-start gap-3 rounded-2xl border border-warn/45 bg-warn/[0.08] p-4 text-fg">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-warn text-xs font-bold text-bg">
                  {guide.steps.length + 1}
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-warn">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    {guide.warning.title}
                  </div>
                  <p className="leading-relaxed text-fg/90">{guide.warning.text}</p>
                </div>
              </li>
            )}

            <li className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ok/35 bg-ok/[0.05] p-4">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ok text-xs font-bold text-bg">
                  {guide.steps.length + (guide.warning ? 2 : 1)}
                </span>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-ok">
                    Verifica finale
                  </div>
                  <div className="mt-0.5 text-sm font-semibold text-fg">Fatto! Controlla che torni verde</div>
                  <p className="mt-0.5 text-muted">
                    {serverMode === 'agent'
                      ? 'ProxPulse si aggiorna da solo entro pochi secondi, oppure premi il pulsante qui accanto.'
                      : 'Premi il pulsante qui accanto per rileggere subito la nuova scadenza.'}
                  </p>
                </div>
              </div>
              {onRefresh && (
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={refreshing}
                  className="btn-primary px-4 py-2 text-xs"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Ho rinnovato · Verifica ora
                </button>
              )}
            </li>
          </ol>

          {cert.fingerprint && (
            <p className="text-[11px] text-faint">
              Fingerprint SHA-256 attuale:{' '}
              <span className="font-mono text-muted">{cert.fingerprint.slice(0, 35)}…</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Scheda Certificati TLS dei nodi con anelli countdown, timeline e procedura guidata 1-2-3 (PVE & PBS).
 */
export function TlsCertCard({
  certs,
  serverType,
  serverMode,
  serverGuiUrl = '',
  thresholds,
  onRefresh,
  refreshing,
}) {
  if (!certs?.length) return null;
  const warnDays = thresholds?.certWarnDays ?? 30;
  const critDays = thresholds?.certCritDays ?? 7;
  const problemCount = certs.filter((c) => {
    const st = certStatus(c, thresholds);
    return st === 'warning' || st === 'critical';
  }).length;

  return (
    <div id="server-tls-certs" className="scroll-mt-6">
      <Card>
        <CardHeader
          icon={problemCount ? ShieldAlert : ShieldCheck}
          title="Certificati TLS dei nodi"
          subtitle={
            problemCount
              ? `${problemCount} ${problemCount === 1 ? 'certificato richiede' : 'certificati richiedono'} rinnovo · procedura guidata pronta (soglie ${warnDays}g / ${critDays}g)`
              : `Tutti i certificati sono validi · avviso automatico a ${warnDays} giorni e critico a ${critDays} giorni`
          }
        />
        <div className="space-y-3.5 p-5">
          {certs.map((cert) => (
            <CertRow
              key={cert.node + cert.filename}
              cert={cert}
              serverType={serverType}
              serverMode={serverMode}
              serverGuiUrl={serverGuiUrl}
              thresholds={thresholds}
              onRefresh={onRefresh}
              refreshing={refreshing}
            />
          ))}
        </div>
      </Card>
    </div>
  );
}
