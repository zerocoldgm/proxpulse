import { useEffect, useState } from 'react';
import { Plus, Pencil, Server, MapPin } from 'lucide-react';
import AgentModal from '../../components/AgentModal.jsx';
import { api } from '../../api.js';
import { useData } from '../../data.jsx';
import { Card, CardHeader, PageHeader, Empty } from '../../components/ui.jsx';
import { groupBySite, siteNames } from '../../sites.js';
import { ServerForm } from './ServerForm.jsx';
import { ServerTable } from './ServerTable.jsx';

export default function Settings() {
  const { overview, refresh } = useData();
  const [servers, setServers] = useState([]);
  const [editing, setEditing] = useState(null);
  const [agentFor, setAgentFor] = useState(null);

  const load = () => api.get('/servers').then(setServers);
  useEffect(() => {
    load();
  }, []);

  const snapOf = (id) => overview?.servers.find((s) => s.id === id);

  const remove = async (s) => {
    if (!confirm(`Rimuovere "${s.name}" dal monitoraggio?`)) return;
    await api.del(`/servers/${s.id}`);
    await load();
    refresh();
  };

  const rename = async (site) => {
    const to = prompt(
      `Nuovo nome della sede "${site}" (con il nome di un'altra sede, le due vengono unite):`,
      site,
    );
    if (!to || to.trim() === site) return;
    try {
      await api.put('/sites', { from: site, to });
    } catch (e) {
      alert(e.message);
    }
    await load();
    refresh();
  };

  const saved = async (created) => {
    setEditing(null);
    await load();
    // un server nuovo va subito collegato: mostriamo il comando da incollare sui nodi
    if (created?.mode === 'agent') setAgentFor(created);
    setTimeout(refresh, 1500);
  };

  return (
    <>
      <PageHeader
        title="Sedi e server"
        subtitle="Ogni sede raggruppa i suoi server Proxmox VE e Backup Server; ognuno invia i dati con il proprio agent"
        right={
          <button className="btn-primary" onClick={() => setEditing({})}>
            <Plus className="h-4 w-4" /> Aggiungi server
          </button>
        }
      />
      {servers.length ? (
        <div className="space-y-6">
          {groupBySite(servers).map((g) => (
            <Card key={g.name}>
              <CardHeader
                icon={MapPin}
                title={g.name}
                subtitle={
                  g.unassigned
                    ? 'Modifica questi server per assegnarli a una sede'
                    : `${g.servers.length} server`
                }
                right={
                  <div className="flex shrink-0 gap-1.5">
                    {!g.unassigned && (
                      <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => rename(g.name)}>
                        <Pencil className="h-3.5 w-3.5" /> Rinomina
                      </button>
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
        <Card>
          <Empty icon={Server} title="Nessun server collegato">
            Clicca “Aggiungi server”: scegli la sede, poi ti mostreremo il comando da incollare sul server
            Proxmox.
          </Empty>
        </Card>
      )}
      {editing && (
        <ServerForm
          initial={editing}
          sites={siteNames(servers)}
          onClose={() => setEditing(null)}
          onSaved={saved}
        />
      )}
      {agentFor && (
        <AgentModal
          server={agentFor}
          onClose={() => {
            setAgentFor(null);
            load();
            refresh();
          }}
        />
      )}
    </>
  );
}
