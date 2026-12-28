import { useState } from 'react';
import { Smartphone } from 'lucide-react';
import { api } from '../../api.js';
import { dateTime } from '../../format.js';
import { Card, CardHeader, StatusBadge } from '../../components/ui.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { CodeLine } from '../../components/CodeLine.jsx';
import { PasswordField } from '../../components/PasswordField.jsx';
import { QrCode } from '../../components/QrCode.jsx';

/**
 * Accesso Mobile / 4G (e di emergenza): link personale + QR code da salvare sul telefono
 * per autorizzare connessioni 4G/dinamiche per 4h, 24h o in modo permanente.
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
      return 'Link creato: inquadra il QR dal telefono e salvalo nei preferiti (non verrà mostrato di nuovo).';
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
        icon={Smartphone}
        title="Accesso Mobile / 4G"
        subtitle="Sblocco rapido a tempo (4h o 24h) da cellulare o IP dinamico"
        right={
          <StatusBadge
            status={active ? 'ok' : 'disabled'}
            label={active ? `Attivo dal ${dateTime(active.createdAt)}` : 'Non attivo'}
          />
        }
      />
      <form onSubmit={create} className="space-y-4 p-5">
        <ol className="space-y-1.5 rounded-xl border border-line bg-surface-2/50 p-3.5 text-xs text-muted">
          <li>
            <span className="font-semibold text-fg">1.</span> Crea qui il tuo link personale e inquadra il{' '}
            <span className="text-fg">QR code</span> dal telefono.
          </li>
          <li>
            <span className="font-semibold text-fg">2.</span> Salvalo nei preferiti o sulla schermata Home del
            cellulare.
          </li>
          <li>
            <span className="font-semibold text-fg">3.</span> Quando sei in 4G lo apri, inserisci password (+
            2FA se attivo) e scegli <span className="text-fg">4 ore</span> o{' '}
            <span className="text-fg">24 ore</span>: alla scadenza l’IP si rimuove da solo.
          </li>
        </ol>

        {link && (
          <div className="space-y-3 rounded-xl border border-accent/35 bg-accent/10 p-4">
            <div className="flex flex-col items-center gap-3 sm:flex-row">
              <QrCode value={link} size={156} label="QR code accesso mobile 4G" />
              <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
                <div className="text-sm font-semibold text-fg">Inquadra dal tuo smartphone</div>
                <p className="text-xs text-muted">
                  Aprilo sul telefono e salvalo subito nei preferiti: per sicurezza ProxPulse non può
                  mostrartelo di nuovo dopo che esci da questa pagina.
                </p>
              </div>
            </div>
            <CodeLine code={link} />
          </div>
        )}

        <PasswordField
          value={password}
          onChange={setPassword}
          hint={
            active
              ? 'Creando un nuovo link quello di prima smette di funzionare'
              : 'Richiesta di nuovo per creare il link mobile'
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
