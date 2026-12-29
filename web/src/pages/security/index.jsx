import { KeyRound, Laptop, ShieldCheck, Smartphone } from 'lucide-react';
import { Loading, useApi } from '../../useApi.jsx';
import { MetricStrip, PageHeader } from '../../components/ui.jsx';
import { AccessCard } from './AccessCard.jsx';
import { RecoveryCard } from './RecoveryCard.jsx';
import { TwoFactorCard } from './TwoFactorCard.jsx';
import { SessionsCard } from './SessionsCard.jsx';
import { AuditLogCard } from './AuditLogCard.jsx';
import { ViewerTokensCard } from './ViewerTokensCard.jsx';
import { ApiKeysCard } from './ApiKeysCard.jsx';

export default function Security() {
  const { data: access, error, reload } = useApi('/access');
  return (
    <div className="space-y-4">
      <PageHeader
        icon={ShieldCheck}
        iconTone="emerald"
        title="Sicurezza"
        subtitle="IP fisso dell’ufficio, accesso rapido da 4G, 2FA Authenticator e dispositivi connessi"
      />
      {!access ? (
        <Loading error={error} />
      ) : (
        <div className="space-y-5">
          <MetricStrip
            ariaLabel="Stato sicurezza accesso"
            items={[
              {
                icon: ShieldCheck,
                label: 'White list IP',
                value: access.restricted ? `${(access.items || access.entries).length} IP` : 'Aperto',
                sub: access.restricted ? 'Solo indirizzi autorizzati' : 'Nessuna restrizione IP',
                status: access.restricted ? 'ok' : 'warning',
              },
              {
                icon: Smartphone,
                label: 'Accesso Mobile / 4G',
                value: access.recovery ? 'Attivo' : 'Spento',
                sub: access.recovery ? 'Link QR pronto (4h / 24h)' : 'Configurabile sotto',
                status: access.recovery ? 'ok' : 'pending',
              },
              {
                icon: KeyRound,
                label: 'Autenticazione 2FA',
                value: access.twoFactor?.enabled ? 'Attivo' : 'Spento',
                sub: access.twoFactor?.enabled ? 'Authenticator attivo' : 'Consigliato: attiva in 20s',
                status: access.twoFactor?.enabled ? 'ok' : 'pending',
              },
              {
                icon: Laptop,
                label: 'Dispositivi attivi',
                value: `${(access.sessions || []).length}`,
                sub: 'Sessioni aperte ora',
                status: 'ok',
              },
            ]}
          />

          <div className="grid items-start gap-5 xl:grid-cols-2">
            <AccessCard access={access} onSaved={reload} />
            <RecoveryCard access={access} onChange={reload} />
            <TwoFactorCard
              twoFactor={access.twoFactor || { enabled: false, enabledAt: null, recoveryLeft: 0 }}
              onChange={reload}
            />
            <SessionsCard sessions={access.sessions || []} onChange={reload} />
            <ViewerTokensCard tokens={access.viewerTokens || []} onChange={reload} />
            <ApiKeysCard keys={access.apiKeys || []} onChange={reload} />
          </div>

          <AuditLogCard entries={access.audit || []} />
        </div>
      )}
    </div>
  );
}
