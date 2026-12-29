import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { WifiOff } from 'lucide-react';
import { api, NetworkError } from './api.js';
import { DataProvider } from './data.jsx';
import { ToastViewport } from './toast.jsx';
import Layout from './components/Layout.jsx';
import Logo from './components/Logo.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/dashboard/index.jsx';
import { Loading } from './useApi.jsx';

// Code splitting per rotta: la panoramica apre subito, le sezioni secondarie si caricano su richiesta
const SiteDetail = lazy(() => import('./pages/SiteDetail.jsx'));
const ServerDetail = lazy(() => import('./pages/server/index.jsx'));
const Disks = lazy(() => import('./pages/Disks.jsx'));
const Guests = lazy(() => import('./pages/Guests.jsx'));
const Certs = lazy(() => import('./pages/Certs.jsx'));
const Simulator = lazy(() => import('./pages/Simulator.jsx'));
const Alerts = lazy(() => import('./pages/Alerts.jsx'));
const Settings = lazy(() => import('./pages/settings/index.jsx'));
const Agents = lazy(() => import('./pages/agents/index.jsx'));
const Updates = lazy(() => import('./pages/updates/index.jsx'));
const Notifications = lazy(() => import('./pages/notifications/index.jsx'));
const Backup = lazy(() => import('./pages/backup/index.jsx'));
const Security = lazy(() => import('./pages/security/index.jsx'));
const Wallboard = lazy(() => import('./pages/Wallboard.jsx'));

/** ProxPulse non risponde all'apertura: non è il momento di chiedere la password. */
function Unreachable({ onRetry }) {
  return (
    <main className="grid min-h-full place-items-center px-4">
      <div role="alert" className="w-full max-w-sm text-center">
        <Logo className="mx-auto h-12 w-12" />
        <h1 className="mt-4 flex items-center justify-center gap-2 text-lg font-semibold">
          <WifiOff className="h-5 w-5 text-warn" /> ProxPulse non risponde
        </h1>
        <p className="mt-2 text-sm text-muted">
          Controlla la connessione a internet. Se il problema continua, il server potrebbe essere fermo o in
          riavvio.
        </p>
        <button className="btn-primary mt-5" onClick={onRetry}>
          Riprova
        </button>
      </div>
    </main>
  );
}

export default function App() {
  // null = verifica in corso; poi { authenticated, demo, role, site, label } oppure { unreachable: true }
  const [auth, setAuth] = useState(
    /** @type {{ authenticated?: boolean, demo?: boolean, role?: 'admin' | 'wallboard' | 'readonly' | null, site?: string | null, label?: string | null, unreachable?: boolean } | null} */ (
      null
    ),
  );

  const check = useCallback(
    () =>
      api
        .get('/me')
        .then(setAuth)
        .catch((err) =>
          setAuth(err instanceof NetworkError ? { unreachable: true } : { authenticated: false }),
        ),
    [],
  );
  useEffect(() => {
    check();
    const onUnauth = () => setAuth((a) => ({ ...a, authenticated: false }));
    window.addEventListener('pp:unauthorized', onUnauth);
    return () => window.removeEventListener('pp:unauthorized', onUnauth);
  }, [check]);

  if (!auth) return null;
  if (auth.unreachable) return <Unreachable onRetry={check} />;
  if (!auth.authenticated) return <Login onLogin={check} />;

  // l'esito si legge dal server: se la richiesta non è arrivata, la sessione è ancora aperta
  const logout = () => api.post('/logout').then(check, check);
  const role = auth.role || 'admin';

  // Modalità TV Kiosk dedicata: bloccata sulla sola Wallboard, nessun accesso al pannello admin
  if (role === 'wallboard') {
    return (
      <BrowserRouter>
        <DataProvider>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="*" element={<Wallboard kiosk kioskLabel={auth.label} onLogout={logout} />} />
            </Routes>
          </Suspense>
          <ToastViewport />
        </DataProvider>
      </BrowserRouter>
    );
  }

  const readOnly = role === 'readonly';

  return (
    <BrowserRouter>
      <DataProvider>
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="wallboard" element={<Wallboard />} />
            <Route
              element={
                <Layout
                  onLogout={logout}
                  demo={auth.demo}
                  readOnly={readOnly}
                  scopedSite={auth.site}
                  viewerLabel={auth.label}
                />
              }
            >
              <Route index element={<Dashboard readOnly={readOnly} />} />
              <Route path="sites/:site" element={<SiteDetail />} />
              <Route path="servers/:id" element={<ServerDetail readOnly={readOnly} />} />
              <Route path="disks" element={<Disks />} />
              <Route path="guests" element={<Guests />} />
              <Route path="certs" element={<Certs />} />
              <Route path="simulator" element={<Simulator />} />
              <Route path="alerts" element={<Alerts />} />
              {!readOnly && (
                <>
                  <Route path="settings" element={<Settings />} />
                  <Route path="agents" element={<Agents />} />
                  <Route path="updates" element={<Updates />} />
                  <Route path="notifications" element={<Notifications />} />
                  <Route path="backup" element={<Backup />} />
                  <Route path="security" element={<Security />} />
                </>
              )}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </Suspense>
        <ToastViewport />
      </DataProvider>
    </BrowserRouter>
  );
}
