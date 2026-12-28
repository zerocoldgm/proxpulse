import { useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, Pencil, Server, MapPin, Terminal, Trash2, X, ArrowUpRight, ChevronDown } from 'lucide-react';
import AgentModal from '../../components/AgentModal.jsx';
import SiteEnrollModal from '../../components/SiteEnrollModal.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { useDialog } from '../../components/useDialog.js';
import { api } from '../../api.js';
import { useData } from '../../data.jsx';
import { notifyToast } from '../../toast.jsx';
import { Loading, useApi } from '../../useApi.jsx';
import {
  Card,
  CardHeader,
  Field,
  MetricStrip,
  PageHeader,
  Panel,
  Empty,
  StatusBadge,
} from '../../components/ui.jsx';
import { groupBySite, siteNames } from '../../sites.js';
import { ServerForm } from './ServerForm.jsx';
import { ServerTable } from './ServerTable.jsx';

/** @typedef {import('../../../../shared/types.js').Server} Server */

/** Finestra di dialogo pulita in stile Deep Obsidian per rinominare una sede (senza prompt del browser). */
function RenameSiteModal({ site, busy, onClose, onSave }) {
  const [name, setName] = useState(site);
  const titleId = useId();
  const ref = useDialog(onClose);

  const submit = (e) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean || clean === site) {
      onClose();
      return;
    }
    onSave(clean);
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <form
        ref={ref}
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-2xl outline-none"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent/15 text-accent-text">
              <MapPin className="h-4 w-4" />
            </span>
            <div>
              <h2 id={titleId} className="text-base font-semibold">
                Rinomina sede
              </h2>
              <p className="text-xs text-muted">Sede attuale: {site}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="btn-ghost px-2" aria-label="Chiudi">
            <X className="h-4 w-4" />
          </button>
        </div>
        <Field
          label="Nuovo nome della sede"
          hint="Se scrivi il nome di un'altra sede esistente, i server delle due sedi vengono uniti."
        >
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            required
          />
        </Field>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Annulla
          </button>
          <button className="btn-primary" disabled={busy || !name.trim()}>
            Salva nome
          </button>
        </div>
      </form>
    </div>
  );
}

/** Finestra di conferma eliminazione server in stile coerente con il pannello. */
function RemoveServerModal({ server, busy, onClose, onConfirm }) {
  const titleId = useId();
  const ref = useDialog(onClose);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-2xl outline-none"
      >
        <div className="mb-3 flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-crit/15 text-crit">
            <Trash2 className="h-4 w-4" />
          </span>
          <h2 id={titleId} className="text-base font-semibold">
            Rimuovi server
          </h2>
        </div>
        <p className="text-sm text-muted">
          Vuoi rimuovere <span className="font-semibold text-fg">{server.name}</span> dal monitoraggio? I dati
          sul server Proxmox non vengono toccati.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Annulla
          </button>
          <button type="button" className="btn-danger" disabled={busy} onClick={onConfirm}>
            Elimina server
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Settings() {
  const { overview, refresh } = useData();
  const { data: servers, error, reload } = useApi('/servers', { refreshOn: overview });
  const { data: enrollData, reload: reloadEnroll } = useApi('/sites/enrollments', { refreshOn: overview });
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState(/** @type {Partial<Server> | null} */ (null));
  const [agentFor, setAgentFor] = useState(/** @type {Server | null} */ (null));
  const [enrollSite, setEnrollSite] = useState(/** @type {string | null} */ (null));
  const [renamingSite, setRenamingSite] = useState(/** @type {string | null} */ (null));
  const [removingServer, setRemovingServer] = useState(/** @type {Server | null} */ (null));
  const [foldedSites, setFoldedSites] = useState(/** @type {string[]} */ ([]));
  const [busy, result, run] = useAction();

  const toggleFold = (name) =>
    setFoldedSites((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));

  const form = editing ?? servers?.find((s) => s.id === params.get('edit')) ?? null;
  const closeForm = () => {
    setEditing(null);
    if (params.has('edit')) setParams({}, { replace: true });
  };

  const snapOf = (id) => overview?.servers.find((s) => s.id === id);
  const changed = async () => {
    await Promise.all([reload(), reloadEnroll()]);
    refresh();
  };

  const activeEnrollSites = new Set((enrollData?.enrollments || []).map((e) => e.site.toLowerCase()));

  const confirmRemove = () => {
    const target = removingServer;
    if (!target) return;
    setRemovingServer(null);
    run(async () => {
      await api.del(`/servers/${target.id}`);
      await changed();
      const msg = `"${target.name}" rimosso dal monitoraggio.`;
      notifyToast(msg, 'info');
      return msg;
    });
  };

  const confirmRename = (to) => {
    const from = renamingSite;
    if (!from) return;
    setRenamingSite(null);
    run(async () => {
      await api.put('/sites', { from, to });
      await changed();
      const msg = `Sede "${from}" rinominata in "${to}".`;
      notifyToast(msg);
      return msg;
    });
  };

  const saved = async (created) => {
    closeForm();
    await reload();
    if (created?.mode === 'agent') setAgentFor(created);
    setTimeout(refresh, 1500);
  };

  const grouped = groupBySite(
    (servers || []).map((s) => ({
      ...s,
      status: s.enabled === false ? 'disabled' : snapOf(s.id)?.status || 'pending',
    })),
  );

  const onlineServers = (servers || []).filter((s) => snapOf(s.id)?.reachable).length;
  const namedSites = grouped.filter((g) => !g.unassigned).length;

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Server}
        iconTone="blue"
        title="Sedi e server"
        subtitle="Organizza le tue sedi e collega nuovi server Proxmox VE o Backup Server in pochi secondi"
        right={
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary py-1.5 text-xs" onClick={() => setEnrollSite('')}>
              <MapPin className="h-3.5 w-3.5" /> Nuova sede
            </button>
            <button className="btn-ghost py-1.5 text-xs" onClick={() => setEditing({})}>
              <Plus className="h-3.5 w-3.5" /> Aggiungi server
            </button>
          </div>
        }
      />

      {servers && servers.length > 0 && (
        <MetricStrip
          ariaLabel="Riepilogo sedi e server"
          items={[
            {
              icon: MapPin,
              label: 'Sedi attive',
              value: `${namedSites}`,
              sub: grouped.length > namedSites ? '+ server senza sede' : 'Tutte organizzate',
              status: 'ok',
            },
            {
              icon: Server,
              label: 'Server collegati',
              value: `${servers.length}`,
              sub: `${servers.filter((s) => s.type === 'pve').length} PVE · ${servers.filter((s) => s.type === 'pbs').length} PBS`,
              status: 'ok',
            },
            {
              icon: Server,
              label: 'Online ora',
              value: `${onlineServers}/${servers.length}`,
              sub:
                onlineServers < servers.length ? `${servers.length - onlineServers} offline` : 'Tutti online',
              ring: Math.round((onlineServers / servers.length) * 100),
              ringInvert: true,
              status: onlineServers < servers.length ? 'critical' : 'ok',
            },
            {
              icon: Terminal,
              label: 'Comandi sede',
              value: `${activeEnrollSites.size}`,
              sub: activeEnrollSites.size ? 'Auto-registrazione attiva' : 'Generabili in 1 clic',
              status: 'ok',
              onClick: () => setEnrollSite(''),
            },
          ]}
        />
      )}

      {result && <ActionResult result={result} />}

      {!servers ? (
        <Loading error={error} />
      ) : servers.length ? (
        <div className="space-y-4">
          {grouped.map((g) => {
            const folded = foldedSites.includes(g.name);
            const isCrit = g.status === 'critical' || g.status === 'offline';
            const isWarn = g.status === 'warning';
            return (
              <Card key={g.name} className="relative overflow-hidden">
                <span
                  aria-hidden="true"
                  className={`absolute inset-x-0 top-0 h-[2px] ${
                    isCrit ? 'bg-crit' : isWarn ? 'bg-warn' : 'bg-ok/75'
                  }`}
                />
                <CardHeader
                  icon={MapPin}
                  title={g.name}
                  subtitle={
                    <span className="mt-0.5 flex flex-wrap items-center gap-2">
                      <StatusBadge status={g.status} />
                      <span>
                        {g.unassigned
                          ? 'Modifica questi server per assegnarli a una sede'
                          : `${g.servers.length} server${activeEnrollSites.has(g.name.toLowerCase()) ? ' · comando sede attivo' : ''}`}
                      </span>
                    </span>
                  }
                  right={
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      {!g.unassigned && (
                        <>
                          <Link
                            to={`/sites/${encodeURIComponent(g.name)}`}
                            className="btn-ghost px-2.5 py-1.5 text-xs"
                          >
                            Apri <ArrowUpRight className="h-3.5 w-3.5" />
                          </Link>
                          <button
                            className="btn-primary px-3 py-1.5 text-xs"
                            onClick={() => setEnrollSite(g.name)}
                            disabled={busy}
                          >
                            <Terminal className="h-3.5 w-3.5" /> Comando sede
                          </button>
                          <button
                            className="btn-ghost px-2.5 py-1.5 text-xs"
                            onClick={() => setRenamingSite(g.name)}
                            disabled={busy}
                          >
                            <Pencil className="h-3.5 w-3.5" /> Rinomina
                          </button>
                        </>
                      )}
                      <button
                        className="btn-ghost px-2.5 py-1.5 text-xs"
                        onClick={() => setEditing({ site: g.unassigned ? '' : g.name })}
                      >
                        <Plus className="h-3.5 w-3.5" /> Server
                      </button>
                      <button
                        type="button"
                        className="btn-ghost px-2 py-1.5 text-xs"
                        onClick={() => toggleFold(g.name)}
                        aria-expanded={!folded}
                        aria-label={folded ? `Espandi server di ${g.name}` : `Comprimi server di ${g.name}`}
                        title={folded ? 'Mostra server' : 'Nascondi server'}
                      >
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${folded ? '' : 'rotate-180'}`}
                        />
                      </button>
                    </div>
                  }
                />
                {!folded && (
                  <ServerTable
                    servers={g.servers}
                    snapOf={snapOf}
                    onAgent={setAgentFor}
                    onEdit={setEditing}
                    onRemove={setRemovingServer}
                  />
                )}
              </Card>
            );
          })}
        </div>
      ) : (
        <Panel>
          <Empty icon={Server} title="Nessuna sede configurata">
            Clicca “Nuova sede” per ottenere un solo comando da incollare su tutti i server Proxmox VE e
            Backup Server della stessa sede, oppure “Aggiungi server” per crearne uno singolo.
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              <button className="btn-primary" onClick={() => setEnrollSite('')}>
                <MapPin className="h-4 w-4" /> Nuova sede
              </button>
              <button className="btn-ghost" onClick={() => setEditing({})}>
                <Plus className="h-4 w-4" /> Aggiungi server
              </button>
            </div>
          </Empty>
        </Panel>
      )}

      {form && (
        <ServerForm initial={form} sites={siteNames(servers || [])} onClose={closeForm} onSaved={saved} />
      )}
      {agentFor && (
        <AgentModal
          server={agentFor}
          onClose={() => {
            setAgentFor(null);
            changed();
          }}
        />
      )}
      {enrollSite !== null && (
        <SiteEnrollModal
          initialSite={enrollSite}
          sites={siteNames(servers || [])}
          onChanged={reloadEnroll}
          onClose={() => {
            setEnrollSite(null);
            changed();
          }}
        />
      )}
      {renamingSite && (
        <RenameSiteModal
          site={renamingSite}
          busy={busy}
          onClose={() => setRenamingSite(null)}
          onSave={confirmRename}
        />
      )}
      {removingServer && (
        <RemoveServerModal
          server={removingServer}
          busy={busy}
          onClose={() => setRemovingServer(null)}
          onConfirm={confirmRemove}
        />
      )}
    </div>
  );
}
