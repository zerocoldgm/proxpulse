import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BellRing,
  Boxes,
  CircuitBoard,
  DatabaseBackup,
  FileKey2,
  FileText,
  HardDrive,
  LayoutDashboard,
  MapPin,
  Moon,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Send,
  Server,
  ShieldCheck,
  Sun,
  Tv,
  X,
  Zap,
} from 'lucide-react';
import { useData } from '../data.jsx';
import { useTheme } from '../theme.jsx';
import { groupBySite } from '../sites.js';
import { StatusDot } from './ui.jsx';

/**
 * Command Palette universale (Ctrl+K / ⌘K):
 * trova in 0.2 secondi qualsiasi sede, server, disco (anche per seriale!), certificato o azione.
 *
 * @param {{ open: boolean, onClose: () => void, onQuickAdd: () => void, onOpenReport: () => void }} props
 */
export function CommandPalette({ open, onClose, onQuickAdd, onOpenReport }) {
  if (!open) return null;
  return <CommandPaletteDialog onClose={onClose} onQuickAdd={onQuickAdd} onOpenReport={onOpenReport} />;
}

function CommandPaletteDialog({ onClose, onQuickAdd, onOpenReport }) {
  const navigate = useNavigate();
  const { overview, refresh } = useData();
  const { theme, toggle: toggleTheme } = useTheme();
  const [query, setQuery] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef(/** @type {HTMLInputElement | null} */ (null));

  useEffect(() => {
    const id = setTimeout(() => inputRef.current?.focus(), 10);
    return () => clearTimeout(id);
  }, []);

  const items = useMemo(() => {
    const out = [];
    const servers = overview?.servers || [];
    const sites = groupBySite(servers);

    // Azioni rapide subito accessibili
    out.push(
      {
        id: 'act:tv',
        group: 'Azioni rapide',
        title: 'Apri Modalità TV / Wallboard NOC',
        sub: 'Schermo intero con Regia automatica e Mappa Italia Live',
        keywords: 'wallboard tv schermo intero monitor noc regia',
        icon: Tv,
        run: () => navigate('/wallboard'),
      },
      {
        id: 'act:report',
        group: 'Azioni rapide',
        title: 'Scarica Report Salute Infrastruttura (PDF / Stampa)',
        sub: 'Riepilogo esecutivo per sede, dischi, RAID, TLS e UPS',
        keywords: 'report pdf stampa salute export cliente',
        icon: FileText,
        run: () => onOpenReport(),
      },
      {
        id: 'act:add',
        group: 'Azioni rapide',
        title: 'Collega nuova sede o server Proxmox',
        sub: 'Procedura guidata con 1 solo comando da copiare',
        keywords: 'aggiungi nuova sede nuovo server installa agent',
        icon: Plus,
        run: () => onQuickAdd(),
      },
      {
        id: 'act:theme',
        group: 'Azioni rapide',
        title: theme === 'dark' ? 'Passa al tema chiaro' : 'Passa al tema scuro',
        sub: 'Cambia aspetto grafico istantaneamente',
        keywords: 'tema chiaro scuro dark light colori',
        icon: theme === 'dark' ? Sun : Moon,
        run: () => toggleTheme(),
      },
      {
        id: 'act:refresh',
        group: 'Azioni rapide',
        title: 'Aggiorna dati ora',
        sub: 'Ricarica lo stato di tutte le sedi',
        keywords: 'aggiorna refresh ricarica',
        icon: RefreshCw,
        run: () => refresh(),
      },
    );

    // Pagine principali
    const pages = [
      { to: '/', title: 'Panoramica', sub: 'Topologia, Mappa Italia e stato sedi', icon: LayoutDashboard },
      { to: '/disks', title: 'Dischi e RAID', sub: 'Bay dischi, Mappa RAID e temperature', icon: HardDrive },
      {
        to: '/guests',
        title: 'VM e Container',
        sub: 'Inventario globale di tutte le VM/CT su tutte le sedi',
        icon: Boxes,
      },
      {
        to: '/certs',
        title: 'Certificati TLS',
        sub: 'Scadenze 30g/7g e guida 1-2-3 al rinnovo',
        icon: FileKey2,
      },
      {
        to: '/simulator',
        title: 'Simulatore guasti, ECG & 3-2-1',
        sub: 'Simula rotture dischi/nodi, battito ECG live e scudo backup',
        icon: Zap,
      },
      { to: '/alerts', title: 'Avvisi', sub: 'Problemi attivi e cronologia', icon: BellRing },
      { to: '/settings', title: 'Sedi e server', sub: 'Gestione sedi e aggiunta server', icon: Server },
      {
        to: '/agents',
        title: 'Agent sui nodi',
        sub: 'Versioni agent, aggiornamenti e doctor',
        icon: CircuitBoard,
      },
      {
        to: '/updates',
        title: 'Aggiornamenti ProxPulse',
        sub: 'Versione della VPS e changelog',
        icon: Rocket,
      },
      { to: '/notifications', title: 'Notifiche', sub: 'Telegram, Email e Webhook', icon: Send },
      {
        to: '/backup',
        title: 'Backup e migrazione',
        sub: 'Salvataggio configurazione ProxPulse',
        icon: DatabaseBackup,
      },
      {
        to: '/security',
        title: 'Sicurezza e accessi',
        sub: 'IP ufficio, sblocco 4G e 2FA',
        icon: ShieldCheck,
      },
    ];
    for (const p of pages) {
      out.push({
        id: `page:${p.to}`,
        group: 'Pagine',
        title: p.title,
        sub: p.sub,
        keywords: `${p.title} ${p.sub}`,
        icon: p.icon,
        run: () => navigate(p.to),
      });
    }

    // Sedi
    for (const g of sites) {
      out.push({
        id: `site:${g.name}`,
        group: 'Sedi',
        title: g.name,
        sub: `${g.servers.length} server · stato ${g.status}`,
        keywords: `sede ${g.name}`,
        icon: MapPin,
        status: g.status,
        run: () => navigate(`/sites/${encodeURIComponent(g.name)}`),
      });
    }

    // Server, nodi e dischi (inclusa ricerca per seriale!)
    for (const s of servers) {
      out.push({
        id: `srv:${s.id}`,
        group: 'Server',
        title: s.name,
        sub: `${s.site || 'Senza sede'} · ${s.type.toUpperCase()} · ${s.version || (s.reachable ? 'Online' : 'Offline')}`,
        keywords: `${s.name} ${s.site || ''} ${s.type} ${s.host || ''} ${(s.nodes || []).map((n) => n.name).join(' ')}`,
        icon: Server,
        status: s.status,
        run: () => navigate(`/servers/${s.id}`),
      });

      for (const g of (s.guestList || []).slice(0, 120)) {
        out.push({
          id: `guest:${s.id}:${g.type}:${g.vmid}`,
          group: 'VM e Container',
          title: `${g.type === 'qemu' ? 'VM' : 'CT'} ${g.vmid} · ${g.name}`,
          sub: `${s.site ? `${s.site} · ` : ''}${s.name} (${g.node}) · ${g.status === 'running' ? 'Accesa' : 'Spenta'}`,
          keywords: `vm ct container ${g.vmid} ${g.name} ${g.node} ${s.name} ${s.site || ''}`,
          icon: Boxes,
          status: g.status === 'running' ? 'ok' : 'disabled',
          run: () => navigate(`/servers/${s.id}`),
        });
      }

      const seenSerial = new Set();
      for (const h of s.hwraid || []) {
        for (const d of h.drives || []) {
          if (d.serial) seenSerial.add(d.serial);
          out.push({
            id: `hwd:${s.id}:${h.node}:${d.slot}`,
            group: 'Dischi (anche per seriale)',
            title: `${d.slot} · ${d.model || 'Disco RAID'}`,
            sub: `${s.site ? `${s.site} · ` : ''}${s.name} (${h.node})${d.serial ? ` · S/N ${d.serial}` : ''}`,
            keywords: `disco raid ${d.slot} ${d.model || ''} ${d.serial || ''} ${h.node} ${s.name} ${s.site || ''}`,
            icon: HardDrive,
            status: d.health,
            run: () => navigate(`/servers/${s.id}`),
          });
        }
      }
      for (const d of s.disks || []) {
        if (d.serial && seenSerial.has(d.serial)) continue;
        out.push({
          id: `disk:${s.id}:${d.node}:${d.devpath}`,
          group: 'Dischi (anche per seriale)',
          title: `${d.devpath} · ${[d.vendor, d.model].filter(Boolean).join(' ') || 'Disco'}`,
          sub: `${s.site ? `${s.site} · ` : ''}${s.name} (${d.node})${d.serial ? ` · S/N ${d.serial}` : ''}`,
          keywords: `disco smart ${d.devpath} ${d.model || ''} ${d.vendor || ''} ${d.serial || ''} ${d.node} ${s.name} ${s.site || ''}`,
          icon: HardDrive,
          status: d.health === 'FAILED' ? 'critical' : 'ok',
          run: () => navigate(`/servers/${s.id}`),
        });
      }
    }

    return out;
  }, [overview, theme, navigate, onQuickAdd, onOpenReport, toggleTheme, refresh]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 14);
    const terms = q.split(/\s+/);
    return items
      .filter((it) => {
        const hay = `${it.title} ${it.sub} ${it.keywords}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 18);
  }, [items, query]);

  const safeIdx = filtered.length ? Math.min(idx, filtered.length - 1) : 0;

  const exec = (item) => {
    onClose();
    item.run();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length) setIdx((i) => (i + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length) setIdx((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === 'Enter' && filtered[safeIdx]) {
      e.preventDefault();
      exec(filtered[safeIdx]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 p-4 pt-[10vh] backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Ricerca rapida e comandi"
        onKeyDown={onKeyDown}
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-accent-text" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIdx(0);
            }}
            placeholder="Cerca sede, server, seriale disco (es. ZR5A1B2D) o azione…"
            className="w-full bg-transparent text-sm text-fg placeholder:text-muted outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi ricerca rapida"
            className="rounded-lg p-1 text-muted hover:bg-surface-2 hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[58vh] overflow-y-auto p-2">
          {filtered.length ? (
            filtered.map((item, i) => {
              const Icon = item.icon;
              const active = i === safeIdx;
              const prevGroup = i > 0 ? filtered[i - 1].group : null;
              return (
                <div key={item.id}>
                  {item.group !== prevGroup && (
                    <div className="px-3 pb-1 pt-2 text-[10px] font-semibold tracking-wider text-faint uppercase">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setIdx(i)}
                    onClick={() => exec(item)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition ${
                      active ? 'bg-accent/15 text-fg' : 'text-fg/90 hover:bg-surface-2'
                    }`}
                  >
                    <span
                      className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border ${
                        active
                          ? 'border-accent/40 bg-accent/20 text-accent-text'
                          : 'border-line bg-surface-2 text-muted'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{item.title}</span>
                        {item.status && <StatusDot status={item.status} size="h-2 w-2" pulse={false} />}
                      </div>
                      <div className="truncate text-xs text-muted">{item.sub}</div>
                    </div>
                    {active && (
                      <span className="hidden rounded border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted sm:inline">
                        Invio
                      </span>
                    )}
                  </button>
                </div>
              );
            })
          ) : (
            <p className="py-8 text-center text-sm text-muted">
              Nessun risultato per “{query}”. Prova con il nome di una sede, di un server o un seriale disco.
            </p>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line bg-surface-2/60 px-4 py-2 text-[11px] text-muted">
          <span>Usa ↑ ↓ per spostarti · Invio per aprire · Esc per chiudere</span>
          <span className="font-mono">Ctrl+K</span>
        </div>
      </div>
    </div>
  );
}
