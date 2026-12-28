import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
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
  Sun,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ChevronDown,
  SlidersHorizontal,
  Rocket,
  Radio,
  Tv,
} from 'lucide-react';
import Logo from './Logo.jsx';
import QuickAddModal from './QuickAddModal.jsx';
import { ErrorBoundary } from './ErrorBoundary.jsx';
import { StatusDot, TypeBadge } from './ui.jsx';
import { useDialog } from './useDialog.js';
import { useData } from '../data.jsx';
import { useTheme } from '../theme.jsx';
import { ago, until, STATUS_LABEL } from '../format.js';
import { groupBySite } from '../sites.js';

const COLLAPSE_KEY = 'pp_sidebar_collapsed';
const SYSTEM_PATHS = ['/agents', '/updates', '/notifications', '/backup', '/security'];

/**
 * @param {{ to: string, icon: import('react').ElementType, label: string, badge?: number, end?: boolean, collapsed?: boolean }} props
 */
function NavItem({ to, icon: Icon, label, badge, end, collapsed }) {
  return (
    <NavLink
      to={to}
      end={end}
      title={collapsed ? label : undefined}
      className={({ isActive }) =>
        `group relative flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition ${
          collapsed ? 'justify-center px-2' : ''
        } ${
          isActive
            ? 'bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] font-medium text-white shadow-[0_6px_18px_-6px_rgb(37_99_235/0.65)]'
            : 'text-muted hover:bg-surface-2 hover:text-fg'
        }`
      }
    >
      <Icon className="h-4 w-4 shrink-0" />
      {!collapsed && <span className="flex-1 truncate">{label}</span>}
      {collapsed && <span className="sr-only">{label}</span>}
      {badge ? (
        collapsed ? (
          <>
            <span
              className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#dc2626]"
              aria-hidden="true"
            />
            <span className="sr-only"> {badge} problemi aperti</span>
          </>
        ) : (
          <span className="rounded-full bg-[#dc2626] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
            {badge}
            <span className="sr-only"> problemi aperti</span>
          </span>
        )
      ) : null}
    </NavLink>
  );
}

/** Menu a scomparsa su telefono: si chiude con Esc o toccando fuori. */
function MobileMenu({ onClose, children }) {
  const ref = useDialog(onClose);
  return (
    <div className="fixed inset-0 z-40 lg:hidden">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" onClick={onClose} />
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
  const { overview, error, loading, live, refresh } = useData();
  const { theme, toggle: toggleTheme } = useTheme();
  const loc = useLocation();
  const [openOn, setOpenOn] = useState(/** @type {string | null} */ (null));
  const open = openOn === loc.pathname;
  const setOpen = (/** @type {boolean} */ v) => setOpenOn(v ? loc.pathname : null);
  const [quickAdd, setQuickAdd] = useState(/** @type {'choose' | 'site' | 'server' | null} */ (null));
  const inSystemRoute = SYSTEM_PATHS.some((p) => loc.pathname.startsWith(p));
  const [systemOpen, setSystemOpen] = useState(inSystemRoute);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [collapsed]);

  const showSystem = systemOpen || inSystemRoute;
  const alerts = overview?.issues?.filter((i) => i.severity !== 'info').length || 0;
  const servers = overview?.servers || [];
  const sites = groupBySite(servers);
  const onlineCount = overview?.summary?.servers?.online ?? 0;
  const totalCount = overview?.summary?.servers?.total ?? servers.length;

  const renderSidebar = (/** @type {boolean} */ isCollapsed) => (
    <div className="flex h-full flex-col">
      <div
        className={`flex items-center gap-2.5 border-b border-line/70 ${isCollapsed ? 'justify-center px-2 py-4' : 'px-4 py-4'}`}
      >
        <Logo className="h-8 w-8 shrink-0" />
        {!isCollapsed && (
          <div className="min-w-0">
            <div className="text-[15px] font-semibold leading-tight tracking-tight">ProxPulse</div>
            <div className="truncate text-[11px] text-muted">
              {totalCount ? `${onlineCount}/${totalCount} server online` : 'Monitoraggio Proxmox'}
            </div>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 py-3">
        {/* 4 voci essenziali di uso quotidiano */}
        <nav aria-label="Principale" className="space-y-0.5">
          {!isCollapsed && (
            <div className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
              Monitoraggio
            </div>
          )}
          <NavItem to="/" end icon={LayoutDashboard} label="Panoramica" collapsed={isCollapsed} />
          <NavItem to="/disks" icon={HardDrive} label="Dischi e RAID" collapsed={isCollapsed} />
          <NavItem to="/alerts" icon={BellRing} label="Avvisi" badge={alerts} collapsed={isCollapsed} />
          <NavItem to="/settings" icon={Server} label="Sedi e server" collapsed={isCollapsed} />

          {/* Sezione configurazione compatta e richiudibile */}
          {isCollapsed ? (
            <>
              <div className="my-2 border-t border-line/70" aria-hidden="true" />
              <NavItem to="/agents" icon={CircuitBoard} label="Agent" collapsed />
              <NavItem to="/updates" icon={Rocket} label="Aggiornamenti" collapsed />
              <NavItem to="/notifications" icon={Send} label="Notifiche" collapsed />
              <NavItem to="/backup" icon={DatabaseBackup} label="Backup" collapsed />
              <NavItem to="/security" icon={ShieldCheck} label="Sicurezza" collapsed />
            </>
          ) : (
            <div className="pt-3">
              <button
                type="button"
                onClick={() => setSystemOpen((v) => !v)}
                aria-expanded={showSystem}
                className="flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint transition hover:bg-surface-2 hover:text-muted"
              >
                <span className="inline-flex items-center gap-2">
                  <SlidersHorizontal className="h-3 w-3" />
                  Impostazioni
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${showSystem ? 'rotate-180' : ''}`}
                />
              </button>
              {showSystem && (
                <div className="mt-1 space-y-0.5">
                  <NavItem to="/agents" icon={CircuitBoard} label="Agent" />
                  <NavItem to="/updates" icon={Rocket} label="Aggiornamenti" />
                  <NavItem to="/notifications" icon={Send} label="Notifiche" />
                  <NavItem to="/backup" icon={DatabaseBackup} label="Backup" />
                  <NavItem to="/security" icon={ShieldCheck} label="Sicurezza" />
                </div>
              )}
            </div>
          )}
        </nav>

        {/* Elenco rapido delle sedi + tasto "+" per aggiunta immediata */}
        {!isCollapsed && (
          <div className="mt-4 border-t border-line/70 pt-3">
            <div className="mb-1.5 flex items-center justify-between px-3">
              <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">Sedi</span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setQuickAdd('site');
                }}
                aria-label="Aggiungi nuova sede"
                title="Nuova sede"
                className="grid h-5 w-5 place-items-center rounded-md border border-line bg-surface-2 text-muted transition hover:border-accent hover:text-accent-text"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
            <nav aria-label="Sedi" className="space-y-3 pb-3">
              {sites.map((g) => (
                <div key={g.name} role="group" aria-label={g.name}>
                  <NavLink
                    to={`/sites/${encodeURIComponent(g.name)}`}
                    className={({ isActive }) =>
                      `flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                        isActive
                          ? 'bg-accent/15 text-accent-text'
                          : 'text-fg/90 hover:bg-surface-2 hover:text-fg'
                      }`
                    }
                  >
                    <StatusDot
                      status={g.status}
                      size="h-2 w-2"
                      pulse={false}
                      label={STATUS_LABEL[g.status]}
                    />
                    <span className="flex-1 truncate">{g.name}</span>
                    <span className="font-mono text-[10px] font-normal text-faint">{g.servers.length}</span>
                  </NavLink>
                  <div className="ml-[17px] mt-0.5 space-y-0.5 border-l border-line pl-2">
                    {g.servers.map((s) => (
                      <NavLink
                        key={s.id}
                        to={`/servers/${s.id}`}
                        className={({ isActive }) =>
                          `flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs transition ${
                            isActive
                              ? 'bg-accent/15 font-medium text-accent-text'
                              : 'text-muted hover:bg-surface-2 hover:text-fg'
                          }`
                        }
                      >
                        <StatusDot status={s.status} size="h-1.5 w-1.5" label={STATUS_LABEL[s.status]} />
                        <span className="flex-1 truncate">{s.name}</span>
                        <TypeBadge type={s.type} />
                      </NavLink>
                    ))}
                  </div>
                </div>
              ))}
              {!servers.length && <p className="px-3 py-1 text-xs text-faint">Nessuna sede configurata</p>}
            </nav>
          </div>
        )}
      </div>

      <div className="space-y-1 border-t border-line p-2.5">
        {demo && !isCollapsed && (
          <div className="mb-1.5 flex items-center gap-2 rounded-xl border border-info/25 bg-info/10 px-3 py-2 text-xs text-info">
            <FlaskConical className="h-3.5 w-3.5 shrink-0" /> Modalità demo: dati simulati
          </div>
        )}
        <button
          type="button"
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Passa al tema chiaro' : 'Passa al tema scuro'}
          className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-muted transition hover:bg-surface-2 hover:text-fg ${
            isCollapsed ? 'justify-center px-2' : ''
          }`}
        >
          {theme === 'dark' ? <Sun className="h-4 w-4 shrink-0" /> : <Moon className="h-4 w-4 shrink-0" />}
          {!isCollapsed && <span>{theme === 'dark' ? 'Tema chiaro' : 'Tema scuro'}</span>}
          {isCollapsed && <span className="sr-only">{theme === 'dark' ? 'Tema chiaro' : 'Tema scuro'}</span>}
        </button>
        <button
          type="button"
          onClick={onLogout}
          title={isCollapsed ? 'Esci' : undefined}
          className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-crit/90 transition hover:bg-crit/10 hover:text-crit ${
            isCollapsed ? 'justify-center px-2' : ''
          }`}
        >
          <LogOut className="h-4 w-4 shrink-0" />
          {!isCollapsed && <span>Esci</span>}
          {isCollapsed && <span className="sr-only">Esci</span>}
        </button>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={isCollapsed ? 'Espandi barra laterale' : 'Comprimi barra laterale'}
          className={`hidden w-full items-center gap-3 rounded-xl px-3 py-2 text-xs text-faint transition hover:bg-surface-2 hover:text-fg lg:flex ${
            isCollapsed ? 'justify-center px-2' : ''
          }`}
        >
          {isCollapsed ? (
            <PanelLeftOpen className="h-4 w-4 shrink-0" />
          ) : (
            <>
              <PanelLeftClose className="h-4 w-4 shrink-0" />
              <span>Comprimi</span>
            </>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-full">
      <aside
        className={`hidden shrink-0 border-r border-line bg-surface/85 backdrop-blur transition-[width] duration-200 lg:block ${
          collapsed ? 'w-[68px]' : 'w-64'
        }`}
      >
        {renderSidebar(collapsed)}
      </aside>
      {open && <MobileMenu onClose={() => setOpen(false)}>{renderSidebar(false)}</MobileMenu>}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-surface/80 px-4 backdrop-blur lg:px-8">
          <button
            className="btn-ghost px-2 lg:hidden"
            onClick={() => setOpen(!open)}
            aria-label="Menu"
            aria-expanded={open}
          >
            {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
          {overview && (
            <div className="hidden items-center gap-2 text-xs text-muted md:flex">
              <StatusDot
                status={
                  overview.summary.servers.offline || overview.summary.servers.critical
                    ? 'critical'
                    : overview.summary.servers.warning
                      ? 'warning'
                      : 'ok'
                }
                size="h-2 w-2"
                pulse={false}
              />
              <span>
                {onlineCount}/{totalCount} online · {sites.length} {sites.length === 1 ? 'sede' : 'sedi'}
              </span>
              {live && (
                <span className="inline-flex items-center gap-1 rounded-full border border-ok/35 bg-ok/10 px-2 py-0.5 text-[10px] font-semibold text-ok">
                  <Radio className="h-2.5 w-2.5 animate-pulse" /> Live
                </span>
              )}
              <span className="text-faint">· aggiornato {ago(overview.generatedAt)}</span>
            </div>
          )}
          <div className="flex-1" />
          <button type="button" className="btn-primary py-1.5 text-xs" onClick={() => setQuickAdd('choose')}>
            <Plus className="h-3.5 w-3.5" />
            <span>Aggiungi</span>
          </button>
          <Link
            to="/wallboard"
            className="btn-ghost px-2.5 py-1.5"
            aria-label="Modalità TV / Wallboard"
            title="Modalità TV / Wallboard"
          >
            <Tv className="h-3.5 w-3.5" />
          </Link>
          <button
            type="button"
            className="btn-ghost px-2.5 py-1.5"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Attiva tema chiaro' : 'Attiva tema scuro'}
            title={theme === 'dark' ? 'Tema chiaro' : 'Tema scuro'}
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
          <Link
            to="/alerts"
            aria-label={alerts ? `Vai agli avvisi (${alerts} attivi)` : 'Vai agli avvisi'}
            className="btn-ghost relative px-2.5 py-1.5"
          >
            <BellRing className="h-3.5 w-3.5" />
            {alerts > 0 && (
              <span className="absolute -right-1 -top-1 rounded-full bg-[#dc2626] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                {alerts > 99 ? '99+' : alerts}
              </span>
            )}
          </Link>
          <button
            className="btn-ghost px-2.5 py-1.5"
            onClick={refresh}
            disabled={loading}
            aria-label="Aggiorna"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </header>
        {error && <StaleBanner error={error} since={overview?.generatedAt} />}
        <main className="flex-1 overflow-y-auto px-4 py-6 lg:px-8">
          <div className="mx-auto max-w-[1440px]">
            <ErrorBoundary resetKey={loc.pathname}>
              <Outlet />
            </ErrorBoundary>
          </div>
        </main>
      </div>
      {quickAdd && <QuickAddModal initialMode={quickAdd} onClose={() => setQuickAdd(null)} />}
    </div>
  );
}
