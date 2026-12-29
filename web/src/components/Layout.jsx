import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Suspense, lazy, useEffect, useState } from 'react';
import {
  WifiOff,
  LayoutDashboard,
  HardDrive,
  Boxes,
  FileKey2,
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
  ChevronsUpDown,
  SlidersHorizontal,
  Rocket,
  Radio,
  Tv,
  Search,
  Zap,
  Eye,
} from 'lucide-react';
import Logo from './Logo.jsx';
import { ErrorBoundary } from './ErrorBoundary.jsx';

const QuickAddModal = lazy(() => import('./QuickAddModal.jsx'));
const CommandPalette = lazy(() =>
  import('./CommandPalette.jsx').then((m) => ({ default: m.CommandPalette })),
);
const HealthReportModal = lazy(() =>
  import('./HealthReportModal.jsx').then((m) => ({ default: m.HealthReportModal })),
);
import { StatusDot, TypeBadge } from './ui.jsx';
import { useDialog } from './useDialog.js';
import { useData } from '../data.jsx';
import { useTheme } from '../theme.jsx';
import { ago, until, STATUS_LABEL } from '../format.js';
import { groupBySite } from '../sites.js';

const COLLAPSE_KEY = 'pp_sidebar_collapsed';
const OPEN_SITES_KEY = 'pp_sidebar_open_sites';
const SYSTEM_PATHS = ['/agents', '/updates', '/notifications', '/backup', '/security'];

const LED_BG = {
  ok: 'bg-ok',
  warning: 'bg-warn',
  critical: 'bg-crit',
  offline: 'bg-crit',
  pending: 'bg-faint',
  disabled: 'bg-surface-3',
};

/**
 * @param {{ to: string, icon: import('react').ElementType, label: string, badge?: number, badgeLabel?: string, end?: boolean, collapsed?: boolean }} props
 */
function NavItem({ to, icon: Icon, label, badge, badgeLabel = 'problemi aperti', end, collapsed }) {
  return (
    <NavLink
      to={to}
      end={end}
      title={collapsed ? label : undefined}
      className={({ isActive }) =>
        `group relative flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] transition-all ${
          collapsed ? 'justify-center px-2' : ''
        } ${
          isActive
            ? 'bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] font-semibold text-white shadow-[0_6px_20px_-6px_rgb(37_99_235/0.75)]'
            : 'text-muted hover:bg-surface-2/80 hover:text-fg'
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
            <span className="sr-only">
              {' '}
              {badge} {badgeLabel}
            </span>
          </>
        ) : (
          <span className="rounded-full bg-[#dc2626] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
            {badge}
            <span className="sr-only"> {badgeLabel}</span>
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

/**
 * @param {{ onLogout: () => void, demo?: boolean, readOnly?: boolean, scopedSite?: string | null, viewerLabel?: string | null }} props
 */
export default function Layout({ onLogout, demo, readOnly = false, scopedSite = null, viewerLabel = null }) {
  const { overview, error, loading, live, refresh } = useData();
  const { theme, toggle: toggleTheme } = useTheme();
  const loc = useLocation();
  const [openOn, setOpenOn] = useState(/** @type {string | null} */ (null));
  const open = openOn === loc.pathname;
  const setOpen = (/** @type {boolean} */ v) => setOpenOn(v ? loc.pathname : null);
  const [quickAdd, setQuickAdd] = useState(/** @type {'choose' | 'site' | 'server' | null} */ (null));
  const [cmdOpen, setCmdOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const inSystemRoute = SYSTEM_PATHS.some((p) => loc.pathname.startsWith(p));

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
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

  const [openSites, setOpenSites] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(OPEN_SITES_KEY) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(OPEN_SITES_KEY, JSON.stringify(openSites));
    } catch {
      /* ignore */
    }
  }, [openSites]);

  const showSystem = systemOpen || inSystemRoute;
  const alerts = overview?.issues?.filter((i) => i.severity !== 'info').length || 0;
  const expiringCerts = overview?.summary?.certs?.expiring || 0;
  const servers = overview?.servers || [];
  const sites = groupBySite(servers);
  const onlineCount = overview?.summary?.servers?.online ?? 0;
  const totalCount = overview?.summary?.servers?.total ?? servers.length;

  // Se stai guardando la pagina di un server, la sua sede risulta automaticamente espansa
  const activeServerId = loc.pathname.startsWith('/servers/') ? loc.pathname.slice('/servers/'.length) : null;
  const activeSiteOfServer = activeServerId
    ? sites.find((g) => g.servers.some((s) => s.id === activeServerId))?.name || null
    : null;
  const isSiteOpen = (name) => openSites.includes(name) || name === activeSiteOfServer;
  const toggleSite = (name) =>
    setOpenSites((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  const allSitesExpanded = sites.length > 0 && sites.every((g) => isSiteOpen(g.name));
  const toggleAllSites = () => setOpenSites(allSitesExpanded ? [] : sites.map((g) => g.name));

  const renderSidebar = (/** @type {boolean} */ isCollapsed) => (
    <div className="flex h-full flex-col">
      <div
        className={`flex items-center gap-2.5 border-b border-line/60 ${isCollapsed ? 'justify-center px-2 py-3.5' : 'px-4 py-3.5'}`}
      >
        <Logo className="h-8 w-8 shrink-0" />
        {!isCollapsed && (
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[15px] font-bold leading-tight tracking-tight">ProxPulse</span>
              {demo && (
                <span
                  className="inline-flex items-center gap-1 rounded-full border border-info/35 bg-info/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-info"
                  title="Modalità demo: dati simulati"
                >
                  <FlaskConical className="h-2.5 w-2.5" /> Demo
                </span>
              )}
            </div>
            <div className="truncate text-[11px] text-muted">
              {totalCount ? `${onlineCount}/${totalCount} server online` : 'Monitoraggio Proxmox'}
            </div>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 py-3">
        {/* 5 pilastri principali del monitoraggio quotidiano */}
        <nav aria-label="Principale" className="space-y-0.5">
          {!isCollapsed && (
            <div className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
              Controllo
            </div>
          )}
          <NavItem to="/" end icon={LayoutDashboard} label="Panoramica" collapsed={isCollapsed} />
          <NavItem to="/disks" icon={HardDrive} label="Dischi e RAID" collapsed={isCollapsed} />
          <NavItem to="/guests" icon={Boxes} label="VM e CT" collapsed={isCollapsed} />
          <NavItem
            to="/certs"
            icon={FileKey2}
            label="Certificati TLS"
            badge={expiringCerts}
            badgeLabel="da rinnovare"
            collapsed={isCollapsed}
          />
          <NavItem to="/alerts" icon={BellRing} label="Avvisi" badge={alerts} collapsed={isCollapsed} />

          {/* Strumenti di gestione e resilienza separati con discrezione */}
          <div className="my-2.5 border-t border-line/50" aria-hidden="true" />
          {!isCollapsed && (
            <div className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
              Gestione
            </div>
          )}
          {!readOnly && (
            <NavItem to="/settings" icon={Server} label="Sedi e server" collapsed={isCollapsed} />
          )}
          <NavItem to="/simulator" icon={Zap} label="Simulatore" collapsed={isCollapsed} />

          {/* Sezione sistema compatta e richiudibile (solo amministratore) */}
          {!readOnly &&
            (isCollapsed ? (
              <>
                <div className="my-2 border-t border-line/50" aria-hidden="true" />
                <NavItem to="/agents" icon={CircuitBoard} label="Agent" collapsed />
                <NavItem to="/updates" icon={Rocket} label="Aggiornamenti" collapsed />
                <NavItem to="/notifications" icon={Send} label="Notifiche" collapsed />
                <NavItem to="/backup" icon={DatabaseBackup} label="Backup" collapsed />
                <NavItem to="/security" icon={ShieldCheck} label="Sicurezza" collapsed />
              </>
            ) : (
              <div className="pt-1.5">
                <button
                  type="button"
                  onClick={() => setSystemOpen((v) => !v)}
                  aria-expanded={showSystem}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint transition hover:bg-surface-2/80 hover:text-muted"
                >
                  <span className="inline-flex items-center gap-2">
                    <SlidersHorizontal className="h-3 w-3" />
                    Impostazioni
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-200 ${showSystem ? 'rotate-180' : ''}`}
                  />
                </button>
                {showSystem && (
                  <div className="mt-1 space-y-0.5 pl-1">
                    <NavItem to="/agents" icon={CircuitBoard} label="Agent" />
                    <NavItem to="/updates" icon={Rocket} label="Aggiornamenti" />
                    <NavItem to="/notifications" icon={Send} label="Notifiche" />
                    <NavItem to="/backup" icon={DatabaseBackup} label="Backup" />
                    <NavItem to="/security" icon={ShieldCheck} label="Sicurezza" />
                  </div>
                )}
              </div>
            ))}
        </nav>

        {/* Lista Sedi minimalista e silenziosa (senza riquadri rossi urlanti) */}
        {!isCollapsed && (
          <div className="mt-4 border-t border-line/50 pt-3">
            <div className="mb-1.5 flex items-center justify-between px-2.5">
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                Sedi ({sites.length})
              </span>
              <div className="flex items-center gap-1">
                {sites.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleAllSites}
                    aria-label={allSitesExpanded ? 'Comprimi tutte le sedi' : 'Espandi tutte le sedi'}
                    title={allSitesExpanded ? 'Comprimi tutte le sedi' : 'Espandi tutte le sedi'}
                    className="grid h-6 w-6 place-items-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-fg"
                  >
                    <ChevronsUpDown className="h-3 w-3" />
                  </button>
                )}
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      setQuickAdd('site');
                    }}
                    aria-label="Aggiungi nuova sede"
                    title="Nuova sede"
                    className="grid h-6 w-6 place-items-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-accent-text"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            <nav aria-label="Sedi" className="space-y-0.5 pb-3">
              {sites.map((g) => {
                const expanded = isSiteOpen(g.name);
                const siteOnline = g.servers.filter((s) => s.reachable).length;
                const sitePath = `/sites/${encodeURIComponent(g.name)}`;
                const onSitePage = loc.pathname === sitePath;
                return (
                  <div
                    key={g.name}
                    role="group"
                    aria-label={g.name}
                    className={`rounded-xl transition ${onSitePage ? 'bg-accent/12' : 'hover:bg-surface-2/50'}`}
                  >
                    <div className="flex items-center gap-1 px-1.5 py-1">
                      <NavLink
                        to={sitePath}
                        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1.5 py-1 transition"
                      >
                        <StatusDot
                          status={g.status}
                          size="h-2 w-2"
                          pulse={g.status === 'critical' || g.status === 'offline'}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span
                              className={`truncate text-xs font-medium ${
                                onSitePage ? 'font-semibold text-accent-text' : 'text-fg/90'
                              }`}
                            >
                              {g.name}
                            </span>
                            <span className="shrink-0 font-mono text-[10px] text-faint">
                              {siteOnline}/{g.servers.length}
                            </span>
                          </div>
                          {/* Sottile striscia LED live dei server della sede */}
                          <div className="mt-1 flex items-center gap-1" aria-hidden="true">
                            {g.servers.slice(0, 8).map((s) => (
                              <span
                                key={s.id}
                                className={`h-1 flex-1 max-w-[14px] rounded-full ${LED_BG[s.status] || 'bg-faint'}`}
                              />
                            ))}
                            {g.servers.length > 8 && (
                              <span className="font-mono text-[9px] text-faint">+{g.servers.length - 8}</span>
                            )}
                          </div>
                        </div>
                      </NavLink>
                      <button
                        type="button"
                        onClick={() => toggleSite(g.name)}
                        aria-expanded={expanded}
                        aria-label={expanded ? `Comprimi server di ${g.name}` : `Mostra server di ${g.name}`}
                        title={expanded ? 'Comprimi server' : 'Mostra server'}
                        className="grid h-6 w-6 shrink-0 place-items-center rounded-lg text-faint transition hover:bg-surface-2 hover:text-fg"
                      >
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}
                        />
                      </button>
                    </div>

                    {expanded && (
                      <div className="ml-4 space-y-0.5 border-l border-line/70 pb-1.5 pl-2 pr-1.5 pt-0.5">
                        {g.servers.map((s) => (
                          <NavLink
                            key={s.id}
                            to={`/servers/${s.id}`}
                            className={({ isActive }) =>
                              `flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs transition ${
                                isActive
                                  ? 'bg-accent/15 font-semibold text-accent-text'
                                  : 'text-muted hover:bg-surface-2/80 hover:text-fg'
                              }`
                            }
                          >
                            <StatusDot status={s.status} size="h-1.5 w-1.5" label={STATUS_LABEL[s.status]} />
                            <span className="flex-1 truncate">{s.name}</span>
                            <TypeBadge type={s.type} />
                          </NavLink>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
              {!servers.length && <p className="px-3 py-1 text-xs text-faint">Nessuna sede configurata</p>}
            </nav>
          </div>
        )}
      </div>

      {/* Footer compatto e silenzioso */}
      <div className="border-t border-line/60 px-2.5 py-2">
        <div className={`flex items-center gap-1 ${isCollapsed ? 'flex-col' : 'justify-between'}`}>
          <button
            type="button"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Passa al tema chiaro' : 'Passa al tema scuro'}
            className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-muted transition hover:bg-surface-2 hover:text-fg"
          >
            {theme === 'dark' ? (
              <Sun className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Moon className="h-3.5 w-3.5 shrink-0" />
            )}
            {!isCollapsed && <span>{theme === 'dark' ? 'Chiaro' : 'Scuro'}</span>}
            {isCollapsed && (
              <span className="sr-only">{theme === 'dark' ? 'Tema chiaro' : 'Tema scuro'}</span>
            )}
          </button>
          <div className={`flex items-center gap-0.5 ${isCollapsed ? 'flex-col' : ''}`}>
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={isCollapsed ? 'Espandi barra laterale' : 'Comprimi barra laterale'}
              title={isCollapsed ? 'Espandi menu' : 'Comprimi menu'}
              className="hidden h-7 w-7 place-items-center rounded-lg text-faint transition hover:bg-surface-2 hover:text-fg lg:grid"
            >
              {isCollapsed ? (
                <PanelLeftOpen className="h-3.5 w-3.5" />
              ) : (
                <PanelLeftClose className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Esci"
              title="Esci"
              className="grid h-7 w-7 place-items-center rounded-lg text-crit/85 transition hover:bg-crit/12 hover:text-crit"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-full">
      <aside
        className={`hidden shrink-0 border-r border-line/70 bg-surface/90 backdrop-blur-xl transition-[width] duration-200 lg:block ${
          collapsed ? 'w-[66px]' : 'w-60'
        }`}
      >
        {renderSidebar(collapsed)}
      </aside>
      {open && <MobileMenu onClose={() => setOpen(false)}>{renderSidebar(false)}</MobileMenu>}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-13 items-center gap-2 border-b border-line/70 bg-surface/75 px-4 backdrop-blur-xl lg:px-7">
          <button
            className="grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-fg lg:hidden"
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
              <span className="font-medium text-fg/90">
                {onlineCount}/{totalCount} online
              </span>
              <span className="text-faint">·</span>
              <span>
                {sites.length} {sites.length === 1 ? 'sede' : 'sedi'}
              </span>
              {live && (
                <span className="inline-flex items-center gap-1 rounded-full bg-ok/12 px-2 py-0.5 text-[10px] font-semibold text-ok">
                  <Radio className="h-2.5 w-2.5 animate-pulse" /> Live
                </span>
              )}
              <span className="hidden text-faint xl:inline">· {ago(overview.generatedAt)}</span>
            </div>
          )}
          <div className="flex-1" />
          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            className="hidden items-center gap-2 rounded-full border border-line/80 bg-surface-2/70 px-3 py-1.5 text-xs text-muted transition hover:border-line-strong hover:text-fg sm:inline-flex"
            aria-label="Ricerca rapida (Ctrl+K)"
            title="Cerca sede, server, seriale disco o azione (Ctrl+K)"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Cerca sedi, server, dischi…</span>
            <kbd className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-muted">Ctrl+K</kbd>
          </button>
          {readOnly && (
            <span
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-info/35 bg-info/12 px-2.5 py-1 text-[11px] font-semibold text-info"
              title={viewerLabel || 'Accesso tecnico in sola lettura'}
            >
              <Eye className="h-3 w-3" />
              <span>Sola lettura{scopedSite ? ` · ${scopedSite}` : ''}</span>
            </span>
          )}
          <Link
            to="/wallboard"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-accent/45 bg-accent/12 px-3 py-1.5 text-xs font-semibold text-accent-text transition hover:bg-accent/22"
            aria-label="Apri Modalità TV / Wallboard"
            title="Apri la vista a schermo intero per monitor da ufficio / sala controllo"
          >
            <Tv className="h-3.5 w-3.5 shrink-0" />
            <span>
              <span className="hidden sm:inline">Modalità </span>TV
            </span>
          </Link>
          {!readOnly && (
            <button
              type="button"
              className="btn-primary shrink-0 rounded-full px-3 py-1.5 text-xs"
              onClick={() => setQuickAdd('choose')}
              aria-label="Aggiungi sede o server"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Aggiungi</span>
            </button>
          )}
          <div className="flex items-center gap-0.5 pl-1">
            <button
              type="button"
              className="grid h-8 w-8 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-fg"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Attiva tema chiaro' : 'Attiva tema scuro'}
              title={theme === 'dark' ? 'Tema chiaro' : 'Tema scuro'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <Link
              to="/alerts"
              aria-label={alerts ? `Vai agli avvisi (${alerts} attivi)` : 'Vai agli avvisi'}
              className="relative grid h-8 w-8 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-fg"
            >
              <BellRing className="h-4 w-4" />
              {alerts > 0 && (
                <span className="absolute right-0 top-0 rounded-full bg-[#dc2626] px-1 py-0.5 text-[9px] font-bold leading-none text-white">
                  {alerts > 99 ? '99+' : alerts}
                </span>
              )}
            </Link>
            <button
              className="grid h-8 w-8 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-fg disabled:opacity-50"
              onClick={refresh}
              disabled={loading}
              aria-label="Aggiorna"
              title="Aggiorna dati adesso"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </header>
        {error && <StaleBanner error={error} since={overview?.generatedAt} />}
        <main className="flex-1 overflow-y-auto px-4 py-5 lg:px-7">
          <div key={loc.pathname} className="pp-enter mx-auto max-w-[1480px]">
            <ErrorBoundary resetKey={loc.pathname}>
              <Outlet />
            </ErrorBoundary>
          </div>
        </main>
      </div>
      {quickAdd && (
        <Suspense fallback={null}>
          <QuickAddModal initialMode={quickAdd} onClose={() => setQuickAdd(null)} />
        </Suspense>
      )}
      {cmdOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={cmdOpen}
            onClose={() => setCmdOpen(false)}
            onQuickAdd={() => setQuickAdd('choose')}
            onOpenReport={() => setReportOpen(true)}
          />
        </Suspense>
      )}
      {reportOpen && (
        <Suspense fallback={null}>
          <HealthReportModal open={reportOpen} overview={overview} onClose={() => setReportOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
