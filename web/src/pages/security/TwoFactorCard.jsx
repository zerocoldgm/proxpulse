import { useState } from 'react';
import { Check, Copy, KeyRound, RefreshCw, ShieldAlert } from 'lucide-react';
import { api } from '../../api.js';
import { dateTime } from '../../format.js';
import { Card, CardHeader, Field, StatusBadge } from '../../components/ui.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { CodeLine } from '../../components/CodeLine.jsx';
import { PasswordField } from '../../components/PasswordField.jsx';
import { QrCode } from '../../components/QrCode.jsx';

/**
 * Configurazione e gestione 2FA TOTP (Google Authenticator, Microsoft Authenticator, Authy, 1Password)
 * con QR offline, codici di recupero monouso e revoca dei dispositivi fidati.
 * @param {{ twoFactor: { enabled: boolean, enabledAt: string | null, recoveryLeft: number }, onChange: () => void }} props
 */
export function TwoFactorCard({ twoFactor, onChange }) {
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState(/** @type {{ secret: string, uri: string } | null} */ (null));
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState(/** @type {string[]} */ ([]));
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [busy, result, run] = useAction();

  const startSetup = (/** @type {import('react').FormEvent} */ e) => {
    e.preventDefault();
    run(async () => {
      const data = await api.post('/access/2fa/setup', { password });
      setSetup(data);
      setPassword('');
      setCode('');
      return 'QR generato: inquadralo con la tua app Authenticator e inserisci il codice a 6 cifre qui sotto.';
    });
  };

  const confirm = (/** @type {import('react').FormEvent} */ e) => {
    e.preventDefault();
    run(async () => {
      const data = await api.post('/access/2fa/confirm', { code });
      setSetup(null);
      setCode('');
      setRecoveryCodes(data.recoveryCodes || []);
      onChange();
      return '2FA attivo! Salva subito gli 8 codici di recupero in un posto sicuro.';
    });
  };

  const disable = () =>
    run(async () => {
      await api.post('/access/2fa/disable', { password });
      setPassword('');
      setRecoveryCodes([]);
      onChange();
      return 'Autenticazione a 2 fattori disattivata.';
    });

  const regenCodes = () =>
    run(async () => {
      const data = await api.post('/access/2fa/recovery-codes', { password });
      setPassword('');
      setRecoveryCodes(data.recoveryCodes || []);
      onChange();
      return 'Nuovi codici di recupero generati: quelli precedenti non sono più validi.';
    });

  const revokeDevices = () =>
    run(async () => {
      await api.post('/access/2fa/revoke-devices', { password });
      setPassword('');
      onChange();
      return 'Tutti i dispositivi fidati sono stati revocati: al prossimo accesso verrà chiesto il codice 2FA.';
    });

  const copyRecovery = async () => {
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      setCopiedCodes(true);
      setTimeout(() => setCopiedCodes(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <Card>
      <CardHeader
        icon={KeyRound}
        title="Autenticazione a 2 fattori (2FA)"
        subtitle="Codice a 6 cifre (Google / Microsoft Authenticator, Authy, 1Password)"
        right={
          <StatusBadge
            status={twoFactor.enabled ? 'ok' : 'disabled'}
            label={
              twoFactor.enabled
                ? `Attivo${twoFactor.enabledAt ? ` dal ${dateTime(twoFactor.enabledAt)}` : ''}`
                : 'Non attivo'
            }
          />
        }
      />
      <div className="space-y-4 p-5">
        <p className="text-sm text-muted">
          Protegge sia il login normale sia lo <span className="text-fg">sblocco mobile 4G</span>: anche se
          qualcuno conoscesse password e link, senza il tuo telefono non può entrare.
        </p>

        {recoveryCodes.length > 0 && (
          <div className="space-y-3 rounded-xl border border-warn/40 bg-warn/10 p-4">
            <div className="flex items-start gap-2 text-xs text-warn">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                <span className="font-semibold">Salva questi 8 codici di recupero adesso:</span> ognuno vale
                una sola volta se perdi il telefono. Non saranno più visibili dopo aver lasciato questa
                pagina.
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 font-mono text-xs">
              {recoveryCodes.map((c) => (
                <div
                  key={c}
                  className="rounded-lg border border-line bg-surface px-3 py-1.5 text-center font-semibold text-fg"
                >
                  {c}
                </div>
              ))}
            </div>
            <button type="button" className="btn-ghost py-1.5 text-xs" onClick={copyRecovery}>
              {copiedCodes ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedCodes ? 'Codici copiati!' : 'Copia tutti i codici'}
            </button>
          </div>
        )}

        {setup ? (
          <form onSubmit={confirm} className="space-y-4 rounded-xl border border-accent/35 bg-accent/10 p-4">
            <div className="flex flex-col items-center gap-4 sm:flex-row">
              <QrCode value={setup.uri} size={168} label="QR code configurazione 2FA Authenticator" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="text-sm font-semibold text-fg">1. Inquadra con la tua app Authenticator</div>
                <p className="text-xs text-muted">
                  Se preferisci l’inserimento manuale, copia questa chiave segreta:
                </p>
                <CodeLine code={setup.secret} />
              </div>
            </div>
            <Field label="2. Inserisci il codice a 6 cifre mostrato dall’app">
              <input
                className="input font-mono text-base tracking-widest"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
            </Field>
            <ActionResult result={result} />
            <div className="flex flex-wrap gap-2">
              <button className="btn-primary" disabled={busy || code.trim().length < 6}>
                Conferma e attiva 2FA
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  setSetup(null);
                  setCode('');
                }}
              >
                Annulla
              </button>
            </div>
          </form>
        ) : !twoFactor.enabled ? (
          <form onSubmit={startSetup} className="space-y-4">
            <PasswordField
              value={password}
              onChange={setPassword}
              hint="Richiesta per generare la chiave 2FA"
            />
            <ActionResult result={result} />
            <button className="btn-primary" disabled={busy}>
              Configura 2FA
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-line bg-surface-2/50 px-4 py-3 text-xs text-muted">
              Codici di recupero rimasti:{' '}
              <span className="font-mono font-semibold text-fg">{twoFactor.recoveryLeft}</span> su 8
            </div>
            <PasswordField
              value={password}
              onChange={setPassword}
              hint="Richiesta per rigenerare i codici, revocare i dispositivi fidati o disattivare il 2FA"
            />
            <ActionResult result={result} />
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-ghost text-xs" onClick={regenCodes} disabled={busy}>
                <RefreshCw className="h-3.5 w-3.5" /> Rigenera codici di recupero
              </button>
              <button type="button" className="btn-ghost text-xs" onClick={revokeDevices} disabled={busy}>
                Revoca dispositivi fidati
              </button>
              <button type="button" className="btn-ghost text-xs text-crit" onClick={disable} disabled={busy}>
                Disattiva 2FA
              </button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
