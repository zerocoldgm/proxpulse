import { DatabaseBackup, Info, ShieldCheck } from 'lucide-react';
import { useData } from '../../data.jsx';
import { Loading, useApi } from '../../useApi.jsx';
import { Card, CardHeader, PageHeader } from '../../components/ui.jsx';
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

  return (
    <>
      <PageHeader
        icon={DatabaseBackup}
        iconTone="cyan"
        title="Backup e migrazione"
        subtitle="Per cambiare server senza ricollegare i nodi delle sedi"
      />
      <Card className="mb-6">
        <CardHeader icon={Info} title="Come passare a un nuovo server" />
        <ol className="space-y-2 p-5 text-sm text-muted">
          {STEPS.map((step, i) => (
            <li key={step} className="flex gap-3">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-surface-3 text-[11px] font-semibold text-fg">
                {i + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        <p className="flex items-center gap-2 border-t border-line px-5 py-3 text-xs text-faint">
          <ShieldCheck className="h-3.5 w-3.5" /> Il backup contiene i token delle sedi: è cifrato
          (AES-256-GCM) e non si apre senza la passphrase.
        </p>
      </Card>
      {error && <Loading error={error} className="mb-6" />}
      <div className="grid gap-6 xl:grid-cols-2">
        <ExportCard />
        <AutoCard auto={info?.auto} />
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
    </>
  );
}
