import { LogOut, MonitorSmartphone, X } from 'lucide-react';
import { api } from '../../api.js';
import { ago } from '../../format.js';
import { Card, CardHeader, StatusBadge } from '../../components/ui.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';

/**
 * Elenco dei browser/smartphone attualmente loggati al pannello, con revoca immediata.
 * @param {{ sessions: { id: string, ip: string, device: string, createdAt: string, lastSeen: string, current: boolean }[], onChange: () => void }} props
 */
export function SessionsCard({ sessions = [], onChange }) {
  const [busy, result, run] = useAction();
  const others = sessions.filter((s) => !s.current);

  const revokeOne = (id) =>
    run(async () => {
      await api.del(`/access/sessions/${encodeURIComponent(id)}`);
      onChange();
      return 'Dispositivo disconnesso.';
    });

  const revokeOthers = () =>
    run(async () => {
      const res = await api.post('/access/sessions/revoke-others', {});
      onChange();
      return res?.revoked
        ? `Disconnessi ${res.revoked} altri dispositivi.`
        : 'Nessun altro dispositivo attivo.';
    });

  return (
    <Card>
      <CardHeader
        icon={MonitorSmartphone}
        title="Dispositivi connessi"
        subtitle="Browser e smartphone con una sessione aperta adesso"
        right={
          <StatusBadge
            status="ok"
            label={`${sessions.length} ${sessions.length === 1 ? 'attivo' : 'attivi'}`}
          />
        }
      />
      <div className="space-y-4 p-5">
        {sessions.length ? (
          <ul
            aria-label="Dispositivi connessi"
            className="divide-y divide-line/70 rounded-xl border border-line"
          >
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-fg">{s.device}</span>
                    {s.current && (
                      <span className="rounded-full border border-ok/35 bg-ok/15 px-2 py-0.5 text-[10px] font-semibold text-ok">
                        Questo dispositivo
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-muted">
                    {s.ip} · attivo {ago(s.lastSeen)}
                  </div>
                </div>
                {!s.current && (
                  <button
                    type="button"
                    className="btn-ghost px-2 py-1.5"
                    aria-label={`Disconnetti ${s.device}`}
                    onClick={() => revokeOne(s.id)}
                    disabled={busy}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">Nessuna sessione attiva rilevata.</p>
        )}

        <ActionResult result={result} />

        {others.length > 0 && (
          <button type="button" className="btn-ghost text-xs" onClick={revokeOthers} disabled={busy}>
            <LogOut className="h-3.5 w-3.5" /> Disconnetti gli altri dispositivi ({others.length})
          </button>
        )}
      </div>
    </Card>
  );
}
