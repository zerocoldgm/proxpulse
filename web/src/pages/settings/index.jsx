import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Pencil, Server, MapPin, Terminal } from 'lucide-react';
import AgentModal from '../../components/AgentModal.jsx';
import SiteEnrollModal from '../../components/SiteEnrollModal.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { api } from '../../api.js';
import { useData } from '../../data.jsx';
import { Loading, useApi } from '../../useApi.jsx';
import { Card, CardHeader, PageHeader, Panel, Empty } from '../../components/ui.jsx';
import { groupBySite, siteNames } from '../../sites.js';
import { ServerForm } from './ServerForm.jsx';
import { ServerTable } from './ServerTable.jsx';

/** @typedef {import('../../../../shared/types.js').Server} Server */

export default function Settings() {
  const { overview, refresh } = useData();
  // l'elenco segue la panoramica: lo stato degli agent resta aggiornato mentre la pagina è aperta
  const { data: servers, error, reload } = useApi('/servers', { refreshOn: overview });
  const { data: enrollData, reload: reloadEnroll } = useApi('/sites/enrollments', { refreshOn: overview });
  const [params, setParams] = useSearchParams();
  // null = form chiuso; {} = nuovo server; { site } = nuovo server in quella sede; un server = modifica
  const [editing, setEditing] = useState(/** @type {Partial<Server> | null} */ (null));
  const [agentFor, setAgentFor] = useState(/** @type {Server | null} */ (null));
  // null = chiuso; '' = nuova sede; 'Milano' = sede scelta
  const [enrollSite, setEnrollSite] = useState(/** @type {string | null} */ (null));
  const [busy, result, run] = useAction();

  // "Modifica" dalla pagina di un server apre direttamente il suo form (?edit=id)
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

  const remove = (s) => {
    if (!confirm(`Rimuovere "${s.name}" dal monitoraggio?`)) return;
    run(async () => {
      await api.del(`/servers/${s.id}`);
      await changed();
      return `"${s.name}" rimosso dal monitoraggio.`;
    });
  };

  const rename = (site) => {
    const to = prompt(
      `Nuovo nome della sede "${site}" (con il nome di un'altra sede, le due vengono unite):`,
      site,
    )?.trim();
    if (!to || to === site) return;
    run(async () => {
      await api.put('/sites', { from: site, to });
      await changed();
      return `Sede "${site}" rinominata in "${to}".`;
    });
  };

  const saved = async (created) => {
    closeForm();
    await reload();
    // un server nuovo va subito collegato: mostriamo il comando da incollare sui nodi
    if (created?.mode === 'agent') setAgentFor(created);
    setTimeout(refresh, 1500);
  };

  return (
    <>
      <PageHeader
        icon={Server}
        iconTone="blue"
        title="Sedi e server"
        subtitle="Ogni sede raggruppa i suoi server Proxmox VE e Backup Server: puoi collegarli tutti con un solo comando"
        right={
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => setEnrollSite('')}>
              <Terminal className="h-4 w-4" /> Collega una sede
            </button>
            <button className="btn-ghost" onClick={() => setEditing({})}>
              <Plus className="h-4 w-4" /> Aggiungi server
            </button>
          </div>
        }
      />
      {result && (
        <div className="mb-6">
          <ActionResult result={result} />
        </div>
      )}
      {!servers ? (
        <Loading error={error} />
      ) : servers.length ? (
        <div className="space-y-6">
          {groupBySite(servers).map((g) => (
            <Card key={g.name}>
              <CardHeader
                icon={MapPin}
                title={g.name}
                subtitle={
                  g.unassigned
                    ? 'Modifica questi server per assegnarli a una sede'
                    : `${g.servers.length} server${activeEnrollSites.has(g.name.toLowerCase()) ? ' · comando sede attivo' : ''}`
                }
                right={
                  <div className="flex flex-wrap shrink-0 gap-1.5">
                    {!g.unassigned && (
                      <>
                        <button
                          className="btn-ghost px-2.5 py-1.5 text-xs"
                          onClick={() => setEnrollSite(g.name)}
                          disabled={busy}
                        >
                          <Terminal className="h-3.5 w-3.5" /> Comando sede
                        </button>
                        <button
                          className="btn-ghost px-2.5 py-1.5 text-xs"
                          onClick={() => rename(g.name)}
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
                  </div>
                }
              />
              <ServerTable
                servers={g.servers}
                snapOf={snapOf}
                onAgent={setAgentFor}
                onEdit={setEditing}
                onRemove={remove}
              />
            </Card>
          ))}
        </div>
      ) : (
        <Panel>
          <Empty icon={Server} title="Nessun server collegato">
            Clicca “Collega una sede” per ottenere un solo comando da incollare su tutti i server Proxmox VE e
            Backup Server della stessa sede, oppure “Aggiungi server” per crearne uno singolo.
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
    </>
  );
}
