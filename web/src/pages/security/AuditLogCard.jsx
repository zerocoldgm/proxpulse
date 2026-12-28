import { useState } from 'react';
import { ScrollText } from 'lucide-react';
import { Card, CardHeader, StatusDot } from '../../components/ui.jsx';
import { ago, dateTime } from '../../format.js';

const ACTION_LABEL = {
  login_ok: 'Accesso riuscito',
  login_failed: 'Accesso rifiutato',
  panel_unlocked: 'Sblocco mobile 4G',
  ip_whitelist_updated: 'Whitelist IP',
  mobile_link_created: 'Link mobile creato',
  mobile_link_revoked: 'Link mobile revocato',
  '2fa_enabled': '2FA attivato',
  '2fa_disabled': '2FA disattivato',
  '2fa_recovery_regenerated': 'Codici 2FA',
  '2fa_devices_revoked': 'Dispositivi 2FA',
  session_revoked: 'Sessione chiusa',
  other_sessions_revoked: 'Altre sessioni chiuse',
  agent_signing_key_changed: 'Chiave firma Agent',
  agent_update_requested: 'Update Agent',
  agent_update_all_requested: 'Update flotta Agent',
  agent_token_rotated: 'Token Agent rigenerato',
  maintenance_schedule_added: 'Finestra manutenzione',
};

const SEV_DOT = {
  info: 'ok',
  warning: 'warning',
  critical: 'critical',
};

/**
 * Registro persistente degli eventi di sicurezza del pannello (Audit Log).
 * @param {{ entries: Array<{ at: string, action: string, detail: string, ip?: string, severity?: string }> }} props
 */
export function AuditLogCard({ entries = [] }) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? entries : entries.slice(0, 12);

  return (
    <Card>
      <CardHeader
        icon={ScrollText}
        title="Registro eventi di sicurezza (Audit Log)"
        subtitle="Accessi, modifiche IP, 2FA, rotazione token e aggiornamenti remoti degli agent"
        right={
          entries.length > 12 ? (
            <button type="button" className="btn-ghost py-1 text-xs" onClick={() => setExpanded((v) => !v)}>
              {expanded ? 'Mostra meno' : `Mostra tutti (${entries.length})`}
            </button>
          ) : undefined
        }
      />
      {shown.length ? (
        <ul className="divide-y divide-line/70">
          {shown.map((e, idx) => {
            const dotStatus = SEV_DOT[e.severity || 'info'] || 'ok';
            const badge = ACTION_LABEL[e.action] || e.action;
            return (
              <li
                key={`${e.at}-${e.action}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <StatusDot status={dotStatus} size="h-2 w-2" pulse={false} />
                  <span className="shrink-0 rounded-md border border-line bg-surface-2 px-2 py-0.5 font-medium text-fg">
                    {badge}
                  </span>
                  <span className="min-w-0 truncate text-muted" title={e.detail}>
                    {e.detail}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-3 text-[11px] text-faint">
                  {e.ip && (
                    <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-muted">{e.ip}</span>
                  )}
                  <span title={dateTime(e.at)}>{ago(e.at)}</span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-5 py-4 text-xs text-muted">
          Nessun evento registrato finora: accessi e modifiche di sicurezza appariranno qui automaticamente.
        </p>
      )}
    </Card>
  );
}
