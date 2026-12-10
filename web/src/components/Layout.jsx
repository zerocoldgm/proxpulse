import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useState } from 'react';
import {
  WifiOff,
  LayoutDashboard,
  HardDrive,
  BellRing,
  Server,
  LogOut,
  RefreshCw,
  Menu,
  X,
  FlaskConical,
  DatabaseBackup,
  Send,
  ShieldCheck,
  CircuitBoard,
} from 'lucide-react';
import Logo from './Logo.jsx';
import { ErrorBoundary } from './ErrorBoundary.jsx';
import { StatusDot, TypeBadge } from './ui.jsx';
import { useDialog } from './useDialog.js';
import { useData } from '../data.jsx';
import { ago, until, STATUS_LABEL } from '../format.js';
import { groupBySite } from '../sites.js';

/** @param {{ to: string, icon: import('react').ElementType, label: string, badge?: number, end?: boolean }} props */
function NavItem({ to, icon: Icon, label, badge, end }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `group flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${
          isActive
            ? 'bg-surface-3 text-fg shadow-[inset_2px_0_0_0_var(--color-accent)]'
            : 'text-muted hover:bg-surface-2 hover:text-fg'
        }`
      }
    >
      <Icon className="h-4 w-4" />
      <span className="flex-1">{label}</span>
      {badge ? (
        <span className="rounded-full bg-crit/25 px-1.5 text-[11px] font-semibold text-fg">
          {badge}
          <span className="sr-only"> problemi aperti</span>
        </span>
      ) : null}
    </NavLink>
  );
}

/** Menu a scomparsa su telefono: si chiude con Esc o toccando fuori. */
function MobileMenu({ onClose, children }) {
  const ref = useDialog(onClose);
  return (
    <div className="fixed inset-0 z-40 lg:hidden">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <aside
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        className="absolute inset-y-0 left-0 w-72 border-r border-line bg-surface outline-none"
      >
        {children}
      </aside>
    </div>
  );
}

/** I dati non si aggiornano più: va detto chiaramente, altrimenti lo schermo sembra "tutto a posto". */
function StaleBanner({ error, since }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 border-b border-warn/30 bg-warn/10 px-4 py-2.5 text-sm text-warn lg:px-8"
    >
      <WifiOff className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        {error}{' '}
        {since
          ? `I dati mostrati sono fermi alle ${until(since)}: nuovo tentativo automatico ogni pochi secondi.`
          : 'Nuovo tentativo automatico ogni pochi secondi.'}
      </span>
    </div>
  );
}

export default function Layout({ onLogout, demo }) {
  const { overview, error, loading, refresh } = useData();
  const loc = useLocation();
  // il menu mobile resta aperto solo sulla pagina in cui è stato aperto
  const [openOn, setOpenOn] = useState(/** @type {string | null} */ (null));
  const open = openOn === loc.pathname;
  const setOpen = (/** @type {boolean} */ v) => setOpenOn(v ? loc.pathname : null);

  const alerts = overview?.issues?.filter((i) => i.severity !== 'info').length || 0;
  const servers = overview?.servers || [];

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-5 py-5">
        <Logo />
        <div>
          <div className="text-[15px] font-semibold leading-tight tracking-tight">ProxPulse</div>
          <div className="text-[11px] text-muted">Proxmox VE · Backup Server</div>
        </div>
      </div>
      <nav className="space-y-1 px-3">
        <NavItem to="/" end icon={LayoutDashboard} label="Panoramica" />
        <NavItem to="/disks" icon={HardDrive} label="Dischi e RAID" />
        <NavItem to="/alerts" icon={BellRing} label="Avvisi" badge={alerts} />
        <NavItem to="/settings" icon={Server} label="Sedi e server" />
        <NavItem to="/agents" icon={CircuitBoard} label="Agent" />
        <NavItem to="/notifications" icon={Send} label="Notifiche" />
        <NavItem to="/backup" icon={DatabaseBackup} label="Backup" />
        <NavItem to="/security" icon={ShieldCheck} label="Sicurezza" />
      </nav>
      <div className="mt-6 px-5 text-[11px] font-medium uppercase tracking-wider text-faint">Sedi</div>
      <nav aria-label="Sedi" className="mt-2 flex-1 space-y-3 overflow-y-auto px-3 pb-3">
        {groupBySite(servers).map((g) => (
          <div key={g.name} role="group" aria-label={g.name}>
            <div className="flex items-center gap-2 px-3 py-1 text-xs font-medium text-fg/80">
              <StatusDot status={g.status} size="h-2 w-2" pulse={false} label={STATUS_LABEL[g.status]} />
              <span className="truncate">{g.name}</span>
            </div>
            <div className="ml-[17px] space-y-0.5 border-l border-line pl-2">
              {g.servers.map((s) => (
                <NavLink
                  key={s.id}
                  to={`/servers/${s.id}`}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition ${isActive ? 'bg-surface-3 text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg'}`
                  }
                >
                  <StatusDot status={s.status} size="h-2 w-2" label={STATUS_LABEL[s.status]} />
                  <span className="flex-1 truncate">{s.name}</span>
                  <TypeBadge type={s.type} />
                </NavLink>
              ))}
            </div>
          </div>
        ))}
        {!servers.length && <p className="px-3 py-1 text-xs text-faint">Nessuna sede configurata</p>}
      </nav>
      <div className="border-t border-line p-3">
        {demo && (
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-info/25 bg-info/10 px-3 py-2 text-xs text-info">
            <FlaskConical className="h-3.5 w-3.5" /> Modalità demo: dati simulati
          </div>
        )}
        <button
          onClick={onLogout}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted transition hover:bg-surface-2 hover:text-fg"
        >
          <LogOut className="h-4 w-4" /> Esci
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-full">
      <aside className="hidden w-64 shrink-0 border-r border-line bg-surface/60 backdrop-blur lg:block">
        {sidebar}
      </aside>
      {open && <MobileMenu onClose={() => setOpen(false)}>{sidebar}</MobileMenu>}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-bg/75 px-4 backdrop-blur lg:px-8">
          <button
            className="btn-ghost px-2 lg:hidden"
            onClick={() => setOpen(!open)}
            aria-label="Menu"
            aria-expanded={open}
          >
            {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
          <div className="flex-1" />
          {overview && <span className="text-xs text-muted">Aggiornato {ago(overview.generatedAt)}</span>}
          <button className="btn-ghost py-1.5" onClick={refresh} disabled={loading} aria-label="Aggiorna">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Aggiorna</span>
          </button>
        </header>
        {error && <StaleBanner error={error} since={overview?.generatedAt} />}
        <main className="flex-1 overflow-y-auto px-4 py-6 lg:px-8">
          <div className="mx-auto max-w-7xl">
            <ErrorBoundary resetKey={loc.pathname}>
              <Outlet />
            </ErrorBoundary>
          </div>
        </main>
      </div>
    </div>
  );
}
