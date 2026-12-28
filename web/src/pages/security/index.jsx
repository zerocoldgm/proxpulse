import { KeyRound, ShieldCheck, Smartphone } from 'lucide-react';
import { Loading, useApi } from '../../useApi.jsx';
import { PageHeader, Panel, StatusDot } from '../../components/ui.jsx';
import { AccessCard } from './AccessCard.jsx';
import { RecoveryCard } from './RecoveryCard.jsx';
import { TwoFactorCard } from './TwoFactorCard.jsx';
import { SessionsCard } from './SessionsCard.jsx';

export default function Security() {
  const { data: access, error, reload } = useApi('/access');
  return (
    <>
      <PageHeader
        icon={ShieldCheck}
        iconTone="emerald"
        title="Sicurezza"
        subtitle="IP fisso dell’ufficio, accesso rapido da 4G, 2FA Authenticator e dispositivi connessi"
      />
      {!access ? (
        <Loading error={error} />
      ) : (
        <div className="space-y-6">
          {/* Riepilogo visivo immediato dei 3 pilastri di accesso */}
          <div className="grid gap-3 sm:grid-cols-3">
            <Panel className="flex items-center gap-3.5 p-4">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-accent-text">
                <ShieldCheck className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <StatusDot status={access.restricted ? 'ok' : 'warning'} size="h-2 w-2" pulse={false} />
                  White list IP
                </div>
                <p className="mt-0.5 truncate text-xs text-muted">
                  {access.restricted
                    ? `${(access.items || access.entries).length} indirizzi autorizzati`
                    : 'Aperto a tutti gli IP'}
                </p>
              </div>
            </Panel>
            <Panel className="flex items-center gap-3.5 p-4">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-accent-text">
                <Smartphone className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <StatusDot status={access.recovery ? 'ok' : 'pending'} size="h-2 w-2" pulse={false} />
                  Accesso Mobile / 4G
                </div>
                <p className="mt-0.5 truncate text-xs text-muted">
                  {access.recovery ? 'Link QR attivo (4h / 24h)' : 'Non ancora configurato'}
                </p>
              </div>
            </Panel>
            <Panel className="flex items-center gap-3.5 p-4">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-accent-text">
                <KeyRound className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <StatusDot
                    status={access.twoFactor?.enabled ? 'ok' : 'pending'}
                    size="h-2 w-2"
                    pulse={false}
                  />
                  Autenticazione 2FA
                </div>
                <p className="mt-0.5 truncate text-xs text-muted">
                  {access.twoFactor?.enabled ? 'Attivo (Authenticator)' : 'Consigliato: attiva in 20s'}
                </p>
              </div>
            </Panel>
          </div>

          <div className="grid items-start gap-6 xl:grid-cols-2">
            <AccessCard access={access} onSaved={reload} />
            <RecoveryCard access={access} onChange={reload} />
            <TwoFactorCard
              twoFactor={access.twoFactor || { enabled: false, enabledAt: null, recoveryLeft: 0 }}
              onChange={reload}
            />
            <SessionsCard sessions={access.sessions || []} onChange={reload} />
          </div>
        </div>
      )}
    </>
  );
}
