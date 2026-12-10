import { CalendarClock, Download } from 'lucide-react';
import { bytes, dateTime } from '../../format.js';
import { Card, CardHeader, Empty, StatusBadge } from '../../components/ui.jsx';

export function AutoCard({ auto }) {
  return (
    <Card>
      <CardHeader
        icon={CalendarClock}
        title="Backup automatici"
        subtitle={auto?.enabled ? `Uno al giorno, conservati gli ultimi ${auto.keep}` : 'Non attivi'}
        right={
          auto && (
            <StatusBadge
              status={auto.enabled ? 'ok' : 'disabled'}
              label={auto.enabled ? 'Attivi' : 'Disattivati'}
            />
          )
        }
      />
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
          Cifrati con la passphrase dei backup (BACKUP_PASSPHRASE). Si trovano sulla VPS in data/backups:
          attiva la copia esterna qui sotto per averli anche fuori dal server.
        </p>
      )}
    </Card>
  );
}
