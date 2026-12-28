import { useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Terminal,
  Sparkles,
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

/** Estrae un nome leggibile dall'emittente X.509 (es. "Let's Encrypt · R11" o "Proxmox Virtual Environment"). */
function formatIssuer(raw) {
  if (!raw) return 'Non indicato';
  const org = raw.match(/(?:^|[/,]\s*)O\s*=\s*([^/,]+)/)?.[1]?.trim();
  const cn = raw.match(/(?:^|[/,]\s*)CN\s*=\s*([^/,]+)/)?.[1]?.trim();
  if (org && cn && org !== cn) return `${org} (${cn})`;
  return org || cn || raw;
}

/** Istruzioni contestuali pronte all'uso per rinnovare il certificato sul nodo Proxmox. */
function renewalGuide(serverType, cert) {
  const isPbs = serverType === 'pbs';
  if (cert.kind === 'acme') {
    return {
      summary: isPbs
        ? 'Su Proxmox Backup Server il certificato ACME si rinnova in automatico tramite timer di sistema. Se scade entro 30 giorni probabilmente il rinnovo automatico ha avuto un blocco (DNS, porta 80 o token scaduto).'
        : 'Su Proxmox VE il certificato ACME si rinnova in automatico tramite pve-daily-update. Se scade entro 30 giorni probabilmente il rinnovo automatico ha avuto un blocco (DNS, porta 80 o token scaduto).',
      guiPath: isPbs
        ? 'Interfaccia PBS → Configuration → Certificates → Order Certificates Now'
        : `Interfaccia Proxmox → nodo ${cert.node} → System → Certificates → Order Certificates Now`,
      command: isPbs ? 'proxmox-backup-manager acme cert renew --force' : 'pvenode acme cert renew --force',
      warning: null,
      tip: 'Il rinnovo ricarica solo il pannello web di Proxmox: nessuna VM o container viene riavviato.',
    };
  }
  if (cert.kind === 'self-signed') {
    if (isPbs) {
      return {
        summary:
          'Questo Proxmox Backup Server usa un certificato self-signed locale. Puoi rigenerarlo in 5 secondi via SSH senza interrompere i dischi o i datastore.',
        guiPath: null,
        command: 'proxmox-backup-manager cert update --force && systemctl reload proxmox-backup-proxy',
        warning:
          'Attenzione al fingerprint: rigenerando un certificato self-signed su PBS cambia il suo fingerprint SHA-256. Dopo il rinnovo leggi il nuovo fingerprint col comando qui sotto e aggiornalo nello storage PBS dei tuoi server Proxmox VE (Datacenter → Storage → Modifica), altrimenti i backup falliranno.',
        extraCommand: 'proxmox-backup-manager cert info | grep Fingerprint',
        tip: "Consiglio: configurando Let's Encrypt (ACME) su PBS il rinnovo diventa 100% automatico e non devi più gestire il fingerprint sui server PVE.",
      };
    }
    return {
      summary:
        'Proxmox VE rigenera di norma il certificato standard quando mancano meno di 14 giorni, ma se il cluster ha avuto problemi o preferisci anticipare puoi rinnovarlo subito in 5 secondi.',
      guiPath: null,
      command: 'pvecm updatecerts --force && systemctl reload pveproxy',
      warning: null,
      tip: 'Ricarica solo il server web (pveproxy): tutte le VM e i container restano accesi senza interruzioni.',
    };
  }
  return {
    summary:
      'Questo nodo usa un certificato personalizzato (CA aziendale o commerciale). Carica il nuovo file certificato (.pem) e la chiave privata (.key) direttamente dalla GUI di Proxmox.',
    guiPath: isPbs
      ? 'Interfaccia PBS → Configuration → Certificates → Upload Custom Certificate'
      : `Interfaccia Proxmox → nodo ${cert.node} → System → Certificates → Upload Custom Certificate`,
    command: null,
    warning: isPbs
      ? 'Se i server PVE si collegano a questo PBS usando un fingerprint fisso, ricorda di aggiornarlo dopo il caricamento del nuovo certificato.'
      : null,
    tip: 'Il caricamento dalla GUI ricarica il proxy TLS automaticamente senza impattare le VM.',
  };
}

function CertRow({ cert, serverType, thresholds }) {
  const status = certStatus(cert, thresholds);
  const days = certDaysLeft(cert);
  const needsAction = status === 'warning' || status === 'critical';
  const [open, setOpen] = useState(needsAction);
  const guide = renewalGuide(serverType, cert);
  const expiresLabel = cert.notAfter ? dateTime(cert.notAfter).split(',')[0] : '—';

  const badgeLabel =
    days !== null && days < 0
      ? `Scaduto da ${Math.abs(days)}g`
      : status === 'critical'
        ? `Scade tra ${days}g`
        : status === 'warning'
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
            className="btn-ghost px-3 py-1.5 text-xs"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <Terminal className="h-3.5 w-3.5" />
            {open ? 'Nascondi guida' : 'Come rinnovare'}
            {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {open && (
        <div className="mt-4 space-y-3 border-t border-line/80 pt-4 text-xs">
          <p className="leading-relaxed text-fg/90">{guide.summary}</p>

          {guide.guiPath && (
            <div className="rounded-xl border border-line bg-surface-2/60 px-3.5 py-2.5 text-fg/90">
              <span className="font-semibold text-accent-text">Opzione 1 · Da interfaccia web:</span>{' '}
              <span>{guide.guiPath}</span>
            </div>
          )}

          {guide.command && (
            <div className="space-y-1.5">
              <div className="font-semibold text-fg/90">
                {guide.guiPath
                  ? `Opzione 2 · Da terminale SSH sul nodo ${cert.node}:`
                  : `Comando rapido da eseguire via SSH su ${cert.node}:`}
              </div>
              <CodeLine code={guide.command} />
            </div>
          )}

          {guide.warning && (
            <div className="space-y-2 rounded-xl border border-warn/40 bg-warn/[0.08] p-3.5 text-fg">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
                <p className="leading-relaxed">{guide.warning}</p>
              </div>
              {guide.extraCommand && <CodeLine code={guide.extraCommand} />}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-muted">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-accent-text" />
              {guide.tip}
            </span>
          </div>

          <p className="text-[11px] text-faint">
            Dopo il rinnovo, premi <strong className="text-muted">Verifica ora</strong> in alto (oppure esegui{' '}
            <span className="font-mono text-muted">proxpulse-agent test</span> sul nodo) per aggiornare subito
            lo stato qui.
            {cert.fingerprint && (
              <>
                {' '}
                · Fingerprint attuale: <span className="font-mono">{cert.fingerprint.slice(0, 29)}…</span>
              </>
            )}
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * Scheda Certificati TLS dei nodi con soglie 30g/7g e guida guidata al rinnovo (PVE & PBS).
 */
export function TlsCertCard({ certs, serverType, thresholds }) {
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
              ? `${problemCount} ${problemCount === 1 ? 'certificato richiede' : 'certificati richiedono'} rinnovo · soglie ${warnDays}g attenzione / ${critDays}g critico`
              : `Tutti i certificati sono validi · avviso automatico a ${warnDays} giorni e critico a ${critDays} giorni`
          }
        />
        <div className="space-y-3 p-5">
          {certs.map((cert) => (
            <CertRow
              key={cert.node + cert.filename}
              cert={cert}
              serverType={serverType}
              thresholds={thresholds}
            />
          ))}
        </div>
      </Card>
    </div>
  );
}
