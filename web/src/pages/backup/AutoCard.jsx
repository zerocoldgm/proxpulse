import { useState } from 'react';
import { CalendarClock, CheckCircle2, Download, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api, errorText } from '../../api.js';
import { ago, bytes, dateTime } from '../../format.js';
import { Card, CardHeader, Empty, StatusBadge } from '../../components/ui.jsx';

export function AutoCard({ auto, onChanged }) {
  const [verifying, setVerifying] = useState(false);
  const [verifyErr, setVerifyErr] = useState('');

  const verifyNow = async () => {
    setVerifying(true);
    setVerifyErr('');
    try {
      await api.post('/backup/verify', {});
      onChanged?.();
    } catch (err) {
      setVerifyErr(errorText(err));
    } finally {
      setVerifying(false);
    }
  };

  const ver = auto?.verification;

  return (
    <Card>
      <CardHeader
        icon={CalendarClock}
        title="Backup automatici"
        subtitle={auto?.enabled ? `Uno al giorno, conservati gli ultimi ${auto.keep}` : 'Non attivi'}
        right={
          auto && (
            <div className="flex items-center gap-2">
              {auto.enabled && auto.files?.length > 0 && (
                <button
                  type="button"
                  onClick={verifyNow}
                  disabled={verifying}
                  className="btn-ghost px-2.5 py-1 text-xs"
                  title="Rilegge e decifra in memoria l'ultimo backup per confermare che non sia corrotto"
                >
                  {verifying ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  )}
                  Verifica ora
                </button>
              )}
              <StatusBadge
                status={auto.enabled ? 'ok' : 'disabled'}
                label={auto.enabled ? 'Attivi' : 'Disattivati'}
              />
            </div>
          )
        }
      />

      {ver && auto?.enabled && (
        <div
          className={`flex items-start gap-2.5 border-b border-line px-5 py-3 text-xs ${
            ver.ok ? 'bg-ok/[0.07] text-ok' : 'bg-crit/10 text-crit'
          }`}
        >
          {ver.ok ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <div className="min-w-0">
            {ver.ok ? (
              <>
                <span className="font-semibold">Ultimo backup verificato e leggibile</span> ·{' '}
                <span className="font-mono">{ver.name}</span> ({ver.servers}{' '}
                {ver.servers === 1 ? 'server' : 'server'}, formato v{ver.version || 2} · controllato{' '}
                {ago(ver.verifiedAt)})
              </>
            ) : (
              <>
                <span className="font-semibold">Verifica backup fallita ({ver.name}):</span> {ver.error}
              </>
            )}
          </div>
        </div>
      )}

      {verifyErr && (
        <p role="alert" className="border-b border-crit/30 bg-crit/10 px-5 py-2.5 text-xs text-crit">
          {verifyErr}
        </p>
      )}

      {!auto ? null : !auto.enabled ? (
        <p className="p-5 text-sm text-muted">
          {auto.problems?.length
            ? `BACKUP_PASSPHRASE troppo debole: servono ${auto.problems.join(', ')}.`
            : 'Imposta BACKUP_PASSPHRASE nel file .env (lo fa lo script di installazione) per avere un backup cifrato ogni giorno.'}
        </p>
      ) : auto.files.length ? (
        <ul className="divide-y divide-line/70">
          {auto.files.map((file) => (
            <li key={file.name} className="flex items-center gap-3 px-5 py-2.5 text-sm">
              <span className="flex-1 font-mono text-xs">{file.name}</span>
              <span className="text-xs text-muted">{dateTime(file.createdAt)}</span>
              <span className="w-16 text-right text-xs text-faint">{bytes(file.size)}</span>
              <a
                className="btn-ghost px-2 py-1.5"
                href={`/api/backup/files/${encodeURIComponent(file.name)}`}
                download
                aria-label={`Scarica ${file.name}`}
              >
                <Download className="h-3.5 w-3.5" />
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <Empty icon={CalendarClock} title="Ancora nessun backup">
          Il primo viene creato pochi minuti dopo l'avvio, se c'è almeno un server.
        </Empty>
      )}
      {auto?.enabled && (
        <p className="border-t border-line px-5 py-3 text-xs text-faint">
          Ogni backup automatico viene verificato automaticamente (decifratura AES-256-GCM + integrità dati)
          subito dopo la scrittura su disco.
        </p>
      )}
    </Card>
  );
}
