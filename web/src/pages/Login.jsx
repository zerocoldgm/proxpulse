import { useState } from 'react';
import { Lock, ArrowRight } from 'lucide-react';
import { api, errorText } from '../api.js';
import Logo from '../components/Logo.jsx';

export default function Login({ onLogin }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/login', { password });
      onLogin();
    } catch (err) {
      setError(errorText(err));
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
                autoFocus
                required
                className="input pl-9"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </label>
          {error && (
            <p
              role="alert"
              className="rounded-lg border border-crit/30 bg-crit/10 px-3 py-2 text-sm text-crit"
            >
              {error}
            </p>
          )}
          <button className="btn-primary w-full" disabled={busy || !password}>
            Accedi <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      </div>
    </main>
  );
}
