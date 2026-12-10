import { useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { api } from './api.js';
import { DataProvider } from './data.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/dashboard/index.jsx';
import ServerDetail from './pages/server/index.jsx';
import Disks from './pages/Disks.jsx';
import Alerts from './pages/Alerts.jsx';
import Settings from './pages/settings/index.jsx';
import Backup from './pages/backup/index.jsx';
import Notifications from './pages/notifications/index.jsx';

export default function App() {
  const [auth, setAuth] = useState(null);

  const check = () =>
    api
      .get('/me')
      .then(setAuth)
      .catch(() => setAuth({ authenticated: false }));
  useEffect(() => {
    check();
    const onUnauth = () => setAuth((a) => ({ ...a, authenticated: false }));
    window.addEventListener('pp:unauthorized', onUnauth);
    return () => window.removeEventListener('pp:unauthorized', onUnauth);
  }, []);

  if (!auth) return null;
  if (!auth.authenticated) return <Login onLogin={check} />;

  const logout = async () => {
    await api.post('/logout');
    setAuth({ ...auth, authenticated: false });
  };

  return (
    <BrowserRouter>
      <DataProvider>
        <Routes>
          <Route element={<Layout onLogout={logout} demo={auth.demo} />}>
            <Route index element={<Dashboard />} />
            <Route path="servers/:id" element={<ServerDetail />} />
            <Route path="disks" element={<Disks />} />
            <Route path="alerts" element={<Alerts />} />
            <Route path="settings" element={<Settings />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="backup" element={<Backup />} />
            <Route path="*" element={<Dashboard />} />
          </Route>
        </Routes>
      </DataProvider>
    </BrowserRouter>
  );
}
