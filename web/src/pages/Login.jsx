import { useState } from 'react';
import { Lock, ArrowRight, KeyRound, ShieldCheck, Activity } from 'lucide-react';
import { ApiError, api, errorText } from '../api.js';
import Logo from '../components/Logo.jsx';

export default function Login({ onLogin }) {
  const [password, setPassword] = useState('');
  const [need2fa, setNeed2fa] = useState(false);
  const [totp, setTotp] = useState('');
  const [trustDevice, setTrustDevice] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/login', need2fa ? { password, totp, trustDevice } : { password });
      onLogin();
    } catch (err) {
      if (err instanceof ApiError && err.data?.requires2fa) {
        setNeed2fa(true);
        setError(totp ? errorText(err) : '');
      } else {
        setError(errorText(err));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="topo-canvas relative grid min-h-full place-items-center overflow-hidden px-4 py-10">
      {/* Alone ambientale blu elettrico */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 h-[540px] w-[540px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#2563eb]/15 blur-[120px]"
      />

      <div className="pp-enter relative w-full max-w-sm">
        <div className="mb-7 flex flex-col items-center text-center">
          <div className="relative grid h-16 w-16 place-items-center rounded-2xl border border-accent/40 bg-surface/90 shadow-[0_12px_36px_-10px_rgb(37_99_235/0.65)]">
            <Logo className="h-10 w-10" />
          </div>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-fg">ProxPulse</h1>
          <p className="mt-1 text-sm text-muted">Controllo visuale per Proxmox VE e Backup Server</p>
        </div>

        <form onSubmit={submit} className="card relative space-y-4 overflow-hidden p-6">
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#3b82f6] to-transparent"
          />
          {/* nome utente fisso: serve solo ai gestori di password per salvare e ritrovare l'accesso */}
          <input type="text" name="username" autoComplete="username" value="admin" readOnly hidden />
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-muted">Password amministratore</span>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                autoFocus={!need2fa}
                required
                placeholder="Inserisci la password"
                className="input pl-9"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </label>

          {need2fa && (
            <div className="space-y-3 rounded-xl border border-accent/35 bg-accent/10 p-3.5">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-fg">
                  Codice Authenticator (6 cifre o codice di recupero)
                </span>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-accent-text" />
                  <input
                    type="text"
                    name="totp"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    required
                    placeholder="123 456"
                    className="input pl-9 font-mono tracking-widest"
                    value={totp}
                    onChange={(e) => setTotp(e.target.value)}
                  />
                </div>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={trustDevice}
                  onChange={(e) => setTrustDevice(e.target.checked)}
                  className="h-4 w-4 accent-[#2563eb]"
                />
                <span>Ricorda questo dispositivo per 30 giorni</span>
              </label>
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-xl border border-crit/35 bg-crit/10 px-3 py-2 text-sm text-crit"
            >
              {error}
            </p>
          )}

          <button
            className="btn-primary w-full py-2.5"
            disabled={busy || !password || (need2fa && !totp.trim())}
          >
            {need2fa ? 'Verifica codice e accedi' : 'Accedi al pannello'} <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] text-faint">
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="h-3.5 w-3.5 text-ok" /> Accesso protetto
          </span>
          <span className="inline-flex items-center gap-1">
            <Activity className="h-3.5 w-3.5 text-accent-text" /> Agent sola lettura
          </span>
        </div>
      </div>
    </main>
  );
}
