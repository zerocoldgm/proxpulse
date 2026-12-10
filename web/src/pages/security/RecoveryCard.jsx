import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api } from '../../api.js';
import { dateTime } from '../../format.js';
import { Card, CardHeader, StatusBadge } from '../../components/ui.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { CodeLine } from '../../components/CodeLine.jsx';
import { PasswordField } from '../../components/PasswordField.jsx';

/**
 * Link di emergenza: per rientrare quando il proprio indirizzo è cambiato e non è più tra quelli ammessi.
 * @param {{ access: { recovery: { createdAt: string } | null }, onChange: () => void }} props
 */
export function RecoveryCard({ access, onChange }) {
  const [password, setPassword] = useState('');
  // l'indirizzo completo arriva solo alla creazione: resta visibile finché non si lascia la pagina
  const [link, setLink] = useState('');
  const [busy, result, run] = useAction();
  const active = access.recovery;

  const create = (/** @type {import('react').FormEvent} */ e) => {
    e.preventDefault();
    run(async () => {
      const created = await api.post('/access/recovery', { password });
      setLink(created.link);
      setPassword('');
      onChange();
      return 'Link creato: salvalo adesso, non verrà mostrato di nuovo.';
    });
  };
  const revoke = () =>
    run(async () => {
      await api.del('/access/recovery');
      setLink('');
      onChange();
      return 'Link disattivato: non funziona più.';
    });

  return (
    <Card>
      <CardHeader
        icon={KeyRound}
        title="Link di emergenza"
        subtitle="Per rientrare se il tuo indirizzo cambia"
        right={
          <StatusBadge
            status={active ? 'ok' : 'disabled'}
            label={active ? `Attivo dal ${dateTime(active.createdAt)}` : 'Non attivo'}
          />
        }
      />
      <form onSubmit={create} className="space-y-4 p-5">
        <p className="text-sm text-muted">
          Se il tuo indirizzo cambia e resti fuori, apri questo link: ti chiede la password, aggiunge
          l'indirizzo da cui ti trovi e apre il pannello, senza passare dal server. Servono sia il link sia la
          password: conservalo nel gestore di password e non condividerlo.
        </p>
        {link && (
          <div className="space-y-2">
            <CodeLine code={link} />
            <p className="text-xs text-warn">
              Salvalo adesso: per sicurezza ProxPulse non lo conserva e non può mostrartelo di nuovo.
            </p>
          </div>
        )}
        <PasswordField
          value={password}
          onChange={setPassword}
          hint={
            active
              ? 'Creando un nuovo link quello di prima smette di funzionare'
              : 'Richiesta di nuovo per creare il link'
          }
        />
        <ActionResult result={result} />
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" disabled={busy}>
            {active ? 'Crea un nuovo link' : 'Crea il link'}
          </button>
          {active && (
            <button type="button" className="btn-ghost" onClick={revoke} disabled={busy}>
              Disattiva
            </button>
          )}
        </div>
      </form>
    </Card>
  );
}
