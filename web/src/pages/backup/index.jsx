import { useState } from 'react';
import { ChevronDown, Cloud, DatabaseBackup, Info, Lock, MoveRight, ShieldCheck } from 'lucide-react';
import { useData } from '../../data.jsx';
import { Loading, useApi } from '../../useApi.jsx';
import { Card, CardHeader, MetricStrip, PageHeader } from '../../components/ui.jsx';
import { ExportCard } from './ExportCard.jsx';
import { AutoCard } from './AutoCard.jsx';
import { OffsiteCard } from './OffsiteCard.jsx';
import { RestoreCard } from './RestoreCard.jsx';
import { MoveCard } from './MoveCard.jsx';

const STEPS = [
  'Scarica un backup qui sopra (o usa uno dei backup automatici) e conserva la passphrase.',
  'Crea la nuova VPS e copia il file sul server: scp proxpulse-….ppbak root@NUOVO-IP:',
  'Sulla nuova VPS: git clone …/proxpulse.git /opt/proxpulse e poi bash deploy/install-vps.sh --restore /root/proxpulse-….ppbak',
  'Stesso dominio: aggiorna il record DNS A con il nuovo IP. Dominio nuovo: usa "Sposta gli agent" qui sotto.',
  'Gli agent si ricollegano da soli entro pochi minuti: controlla che tutte le sedi siano online e spegni il vecchio server.',
];

export default function Backup() {
  const { refresh } = useData();
  const { data: info, error, reload: load } = useApi('/backup');
  const [showGuide, setShowGuide] = useState(false);

  return (
    <div className="space-y-4">
      <PageHeader
        icon={DatabaseBackup}
        iconTone="cyan"
        title="Backup e migrazione"
        subtitle="Backup cifrati AES-256 e migrazione server senza ricollegare i nodi delle sedi"
      />

      {info && (
        <MetricStrip
          ariaLabel="Stato backup ProxPulse"
          items={[
            {
              icon: DatabaseBackup,
              label: 'Backup automatici',
              value: info.auto?.enabled ? `${info.auto.count || 0} file` : 'Spenti',
              sub: info.auto?.enabled ? 'Cifrati automaticamente' : 'Imposta BACKUP_PASSPHRASE',
              status: info.auto?.enabled ? 'ok' : 'warning',
            },
            {
              icon: Cloud,
              label: 'Copia offsite',
              value: info.offsite?.webdav?.enabled || info.offsite?.email?.enabled ? 'Attiva' : 'Spenta',
              sub: 'WebDAV / Storage Box / Email',
              status: info.offsite?.webdav?.enabled || info.offsite?.email?.enabled ? 'ok' : 'pending',
            },
            {
              icon: Lock,
              label: 'Cifratura',
              value: 'AES-256-GCM',
              sub: 'Protetti da passphrase',
              status: 'ok',
            },
            {
              icon: MoveRight,
              label: 'Migrazione agent',
              value: info.agentMoveTo ? 'Attiva' : 'Pronta',
              sub: info.agentMoveTo ? info.agentMoveTo : 'Zero riconfigurazioni',
              status: info.agentMoveTo ? 'info' : 'ok',
            },
          ]}
        />
      )}

      {/* Guida migrazione richiudibile così Export e Ripristino sono subito in alto */}
      <Card>
        <CardHeader
          icon={Info}
          title="Come passare a un nuovo server (5 passi)"
          subtitle="Il backup contiene i token delle sedi cifrati AES-256-GCM"
          right={
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              aria-expanded={showGuide}
              className="btn-ghost px-2.5 py-1 text-xs"
            >
              <span>{showGuide ? 'Nascondi guida' : 'Mostra passi'}</span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showGuide ? 'rotate-180' : ''}`} />
            </button>
          }
        />
        {showGuide && (
          <>
            <ol className="pp-enter space-y-2 p-5 text-sm text-muted">
              {STEPS.map((step, i) => (
                <li key={step} className="flex gap-3">
                  <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-surface-3 text-[11px] font-semibold text-fg">
                    {i + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <p className="flex items-center gap-2 border-t border-line/70 px-5 py-3 text-xs text-faint">
              <ShieldCheck className="h-3.5 w-3.5" /> Il backup non si apre senza la passphrase.
            </p>
          </>
        )}
      </Card>

      {error && <Loading error={error} />}
      <div className="grid gap-5 xl:grid-cols-2">
        <ExportCard />
        <AutoCard auto={info?.auto} onChanged={load} />
        {info?.offsite && (
          <OffsiteCard offsite={info.offsite} autoEnabled={info.auto.enabled} onSaved={load} />
        )}
        <RestoreCard
          onRestored={() => {
            load();
            refresh();
          }}
        />
        <MoveCard current={info?.agentMoveTo} onChange={load} />
      </div>
    </div>
  );
}
