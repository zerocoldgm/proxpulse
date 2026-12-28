import { CheckCircle2, Database, Layers, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { Card, CardHeader, StatusBadge } from '../../components/ui.jsx';
import { ago, bytes } from '../../format.js';

/**
 * Scheda dedicata Proxmox Backup Server (PBS Deep-Dive):
 * Fattore di deduplica (spazio risparmiato!), stato ultimo Verify, Garbage Collection e Sync.
 *
 * @param {{ pbsHealth: any }} props
 */
export function PbsHealthCard({ pbsHealth }) {
  const stores = pbsHealth?.stores || [];
  if (!stores.length) return null;

  const isoFromSec = (sec) => (sec ? new Date(sec * 1000).toISOString() : null);

  return (
    <Card>
      <CardHeader
        icon={Database}
        title="Motore PBS · Deduplica, Verify & Garbage Collection"
        subtitle="Efficienza di compressione/deduplica e salute dei job di manutenzione sui datastore"
      />
      <div className="grid gap-4 p-5 lg:grid-cols-2">
        {stores.map((st) => {
          const hasDedup = typeof st.dedupFactor === 'number' && st.dedupFactor > 0;
          const savedBytes =
            typeof st.gcIndexBytes === 'number' &&
            typeof st.gcDiskBytes === 'number' &&
            st.gcIndexBytes > st.gcDiskBytes
              ? st.gcIndexBytes - st.gcDiskBytes
              : null;

          return (
            <div key={st.store} className="rounded-2xl border border-line bg-surface-2/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="grid h-8 w-8 place-items-center rounded-xl border border-info/35 bg-info/15 text-info">
                    <Layers className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="font-semibold text-fg">Datastore · {st.store}</div>
                    {savedBytes !== null && (
                      <div className="text-[11px] text-muted">
                        {bytes(st.gcIndexBytes)} di backup compressi in {bytes(st.gcDiskBytes)} reali
                      </div>
                    )}
                  </div>
                </div>
                {hasDedup && (
                  <div className="rounded-xl border border-ok/35 bg-ok/10 px-3 py-1 text-right">
                    <div className="text-[10px] font-semibold uppercase text-muted">Deduplica</div>
                    <div className="font-mono text-base font-extrabold text-ok">{st.dedupFactor}×</div>
                  </div>
                )}
              </div>

              <div className="mt-4 grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
                <div className="rounded-xl border border-line bg-surface/80 p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-faint">
                    <ShieldCheck className="h-3 w-3" /> Verify
                  </div>
                  <div className="mt-1 font-medium text-fg">
                    {st.verifyAt ? (
                      <span className="inline-flex items-center gap-1 text-ok">
                        <CheckCircle2 className="h-3 w-3 shrink-0" /> {ago(isoFromSec(st.verifyAt))}
                      </span>
                    ) : (
                      <span className="text-muted">Non recente</span>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-line bg-surface/80 p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-faint">
                    <Trash2 className="h-3 w-3" /> Garbage C.
                  </div>
                  <div className="mt-1 font-medium text-fg">
                    {st.gcAt ? (
                      <span className="inline-flex items-center gap-1 text-ok">
                        <CheckCircle2 className="h-3 w-3 shrink-0" /> {ago(isoFromSec(st.gcAt))}
                      </span>
                    ) : (
                      <span className="text-muted">Non recente</span>
                    )}
                  </div>
                  {st.gcRemovedBytes > 0 && (
                    <div className="mt-0.5 font-mono text-[10px] text-muted">-{bytes(st.gcRemovedBytes)}</div>
                  )}
                </div>

                <div className="rounded-xl border border-line bg-surface/80 p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-faint">
                    <RefreshCw className="h-3 w-3" /> Sync
                  </div>
                  <div className="mt-1 font-medium text-fg">
                    {st.syncAt ? (
                      <StatusBadge status="ok" label={ago(isoFromSec(st.syncAt))} />
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
