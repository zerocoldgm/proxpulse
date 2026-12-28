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
      intro: isPbs
        ? 'Questo certificato Let’s Encrypt di norma si rinnova da solo. Se è sotto i 30 giorni il rinnovo automatico ha avuto un intoppo: segui i passi qui sotto.'
        : 'Questo certificato Let’s Encrypt di norma si rinnova da solo. Se è sotto i 30 giorni il rinnovo automatico ha avuto un intoppo: segui i passi qui sotto.',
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
  defaultOpen = undefined,
}) {
  const status = certStatus(cert, thresholds);
  const days = certDaysLeft(cert);
  const needsAction = status === 'warning' || status === 'critical';
  const [open, setOpen] = useState(defaultOpen ?? needsAction);
  const guide = buildSteps(serverType, serverMode, cert);
  const expiresLabel = cert.notAfter ? dateTime(cert.notAfter).split(',')[0] : '—';

  const badgeLabel =
    days !== null && days < 0
      ? `Scaduto da ${Math.abs(days)}g`
      : status === 'critical' || status === 'warning'
        ? `Scade tra ${days}g`
        : `Valido · ${days}g`;

  return (
    <div
      className={`rounded-2xl border p-4 transition-colors ${
        status === 'critical'
          ? 'border-crit/45 bg-crit/[0.04]'
          : status === 'warning'
            ? 'border-warn/40 bg-warn/[0.04]'
            : 'border-line bg-surface-2/40'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          {serverLabel && (
            <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted">
              {serverLink ? (
                <Link
                  to={serverLink}
                  className="inline-flex items-center gap-1 font-medium text-accent-text hover:underline"
                >
                  <span>{serverLabel}</span>
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              ) : (
                <span className="font-medium text-muted">{serverLabel}</span>
              )}
              <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted">
                {serverType}
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <StatusDot status={status} size="h-2.5 w-2.5" pulse={status === 'critical'} />
            <span className="font-semibold">{cert.node}</span>
            <span className="rounded-md bg-surface-3 px-2 py-0.5 font-mono text-[11px] text-muted">
              {cert.filename}
            </span>
            <span className="rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-[11px] font-medium text-muted">
              {KIND_LABEL[cert.kind] || cert.kind}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
            <span>
              Scadenza: <strong className="text-fg">{expiresLabel}</strong>
            </span>
            <span>Emittente: {formatIssuer(cert.issuer)}</span>
            {cert.san?.length > 0 && (
              <span className="font-mono text-[11px] text-faint">
                {cert.san.slice(0, 3).join(', ')}
                {cert.san.length > 3 ? ` +${cert.san.length - 3}` : ''}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <StatusBadge status={status} label={badgeLabel} />
          <button
            type="button"
            className={needsAction ? 'btn-primary px-3 py-1.5 text-xs' : 'btn-ghost px-3 py-1.5 text-xs'}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <Terminal className="h-3.5 w-3.5" />
            {open ? 'Nascondi guida' : 'Guida al rinnovo'}
            {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {open && (
        <div className="mt-4 space-y-3.5 border-t border-line/80 pt-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ok/30 bg-ok/[0.06] px-3.5 py-2.5 text-fg">
            <span className="inline-flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-ok" />
              Operazione sicura: nessuna VM o container verrà spento o riavviato.
            </span>
          </div>

          <p className="leading-relaxed text-muted">{guide.intro}</p>

          <ol className="space-y-3">
            {guide.steps.map((step, idx) => (
              <li
                key={idx}
                className="flex items-start gap-3 rounded-xl border border-line bg-surface-2/50 p-3.5"
              >
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent-2 text-xs font-bold text-white">
                  {idx + 1}
                </span>
                <div className="min-w-0 flex-1 space-y-2">
                  <div>
                    <div className="font-semibold text-fg">{step.title}</div>
                    <p className="mt-0.5 leading-relaxed text-muted">{step.desc}</p>
                  </div>
                  {step.code && <CodeLine code={step.code} />}
                </div>
              </li>
            ))}

            {guide.warning && (
              <li className="flex items-start gap-3 rounded-xl border border-warn/45 bg-warn/[0.08] p-3.5 text-fg">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-warn text-xs font-bold text-bg">
                  {guide.steps.length + 1}
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5 font-semibold text-warn">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    {guide.warning.title}
                  </div>
                  <p className="leading-relaxed text-fg/90">{guide.warning.text}</p>
                </div>
              </li>
            )}

            <li className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface-2/50 p-3.5">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ok text-xs font-bold text-bg">
                  {guide.steps.length + (guide.warning ? 2 : 1)}
                </span>
                <div>
                  <div className="font-semibold text-fg">Fatto! Controlla che torni verde</div>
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
                  className="btn-primary px-3.5 py-2 text-xs"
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
 * Scheda Certificati TLS dei nodi con soglie 30g/7g e procedura guidata 1-2-3 al rinnovo (PVE & PBS).
 */
export function TlsCertCard({ certs, serverType, serverMode, thresholds, onRefresh, refreshing }) {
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
        <div className="space-y-3 p-5">
          {certs.map((cert) => (
            <CertRow
              key={cert.node + cert.filename}
              cert={cert}
              serverType={serverType}
              serverMode={serverMode}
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
