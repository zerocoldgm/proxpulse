import { ShieldCheck } from 'lucide-react';
import { Loading, useApi } from '../../useApi.jsx';
import { PageHeader } from '../../components/ui.jsx';
import { AccessCard } from './AccessCard.jsx';
import { RecoveryCard } from './RecoveryCard.jsx';

export default function Security() {
  const { data: access, error, reload } = useApi('/access');
  return (
    <>
      <PageHeader
        icon={ShieldCheck}
        iconTone="emerald"
        title="Sicurezza"
        subtitle="Da dove si può aprire questo pannello"
      />
      {!access ? (
        <Loading error={error} />
      ) : (
        <div className="grid items-start gap-6 xl:grid-cols-2">
          <AccessCard access={access} onSaved={reload} />
          <RecoveryCard access={access} onChange={reload} />
        </div>
      )}
    </>
  );
}
