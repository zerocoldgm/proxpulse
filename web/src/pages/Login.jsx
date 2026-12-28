import { useState } from 'react';
import { Lock, ArrowRight, KeyRound } from 'lucide-react';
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
    <main className="grid min-h-full place-items-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <Logo className="h-12 w-12" />
          <h1 className="mt-4 text-2xl font-semibold tracking-tight">ProxPulse</h1>
          <p className="mt-1 text-sm text-muted">Monitoraggio Proxmox VE e Proxmox Backup Server</p>
        </div>
        <form onSubmit={submit} className="card space-y-4 p-6">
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
              className="rounded-lg border border-crit/30 bg-crit/10 px-3 py-2 text-sm text-crit"
            >
              {error}
            </p>
          )}
          <button className="btn-primary w-full" disabled={busy || !password || (need2fa && !totp.trim())}>
            {need2fa ? 'Verifica codice e accedi' : 'Accedi'} <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      </div>
    </main>
  );
}
