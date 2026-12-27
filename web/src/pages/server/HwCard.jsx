import { CircuitBoard, Plug } from 'lucide-react';
import { HwRaidNode } from '../../components/hwraid.jsx';
import { Card, CardHeader } from '../../components/ui.jsx';

export function HwCard({ s, thresholds, onAgent }) {
  const nodes = s.hwraid || [];
  return (
    <Card>
      <CardHeader
        icon={CircuitBoard}
        title="RAID hardware e mdadm"
        subtitle={
          nodes.length
            ? `Dati inviati dall'agent da ${nodes.length} ${nodes.length === 1 ? 'nodo' : 'nodi'}`
            : 'Controller PERC, MegaRAID, Smart Array, Adaptec e RAID software'
        }
        right={
          <button
            className={nodes.length ? 'btn-ghost py-1.5 text-xs' : 'btn-primary py-1.5 text-xs'}
            onClick={onAgent}
          >
            <Plug className="h-3.5 w-3.5" /> {nodes.length ? 'Gestisci agent' : 'Collega agent'}
          </button>
        }
      />
      {nodes.length ? (
        <div className="space-y-4 p-5">
          {nodes.map((h) => (
            <HwRaidNode key={h.node} h={h} thresholds={thresholds} />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3 p-5 text-sm text-muted sm:flex-row sm:items-center">
          <p className="flex-1">
            Se questo server ha un controller RAID hardware (o usa mdadm), collega l'agent: basta incollare un
            comando nella shell del nodo. Con ZFS non serve, lo stato è già nella sezione sopra.
          </p>
          <button className="btn-primary shrink-0" onClick={onAgent}>
            <Plug className="h-4 w-4" /> Collega agent
          </button>
        </div>
      )}
    </Card>
  );
}
