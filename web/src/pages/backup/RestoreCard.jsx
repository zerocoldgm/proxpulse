import { useState } from 'react';
import { ArchiveRestore, Upload } from 'lucide-react';
import { api } from '../../api.js';
import { dateTime } from '../../format.js';
import { Card, CardHeader, Field } from '../../components/ui.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { PasswordField } from '../../components/PasswordField.jsx';

/** Come sul server (server/core/backup.js): un backup vero pesa pochi kB. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

export function RestoreCard({ onRestored }) {
  const [file, setFile] = useState(/** @type {File | null} */ (null));
  const [f, setF] = useState({ passphrase: '', password: '', confirm: false });
  const [busy, result, run] = useAction();

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      if (!file) throw new Error('Scegli il file di backup (.ppbak)');
      if (file.size > MAX_FILE_BYTES)
        throw new Error('Il file è troppo grande per essere un backup di ProxPulse');
      const res = await api.post('/backup/restore', {
        backup: await file.text(),
        passphrase: f.passphrase,
        password: f.password,
      });
      setF({ passphrase: '', password: '', confirm: false });
      onRestored();
      return `Ripristinati ${res.servers} server dal backup del ${dateTime(res.createdAt)}. Gli agent riprendono a inviare entro un minuto.`;
    });
  };

  return (
    <Card>
      <CardHeader
        icon={Upload}
        title="Ripristina da un backup"
        subtitle="Sostituisce tutte le sedi e i server attuali"
      />
      <form onSubmit={submit} className="space-y-4 p-5">
        <Field label="File di backup (.ppbak)">
          <input
            className="input file:mr-3 file:rounded-md file:border-0 file:bg-surface-3 file:px-3 file:py-1 file:text-fg"
            type="file"
            accept=".ppbak,application/json"
            onChange={(e) => setFile(e.target.files?.[0] || null)}
            required
          />
        </Field>
        <Field label="Passphrase del backup">
          <input
            className="input"
            type="password"
            autoComplete="off"
            value={f.passphrase}
            onChange={(e) => setF({ ...f, passphrase: e.target.value })}
            required
          />
        </Field>
        <PasswordField value={f.password} onChange={(password) => setF({ ...f, password })} />
        <label className="flex items-start gap-3 text-sm text-muted">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
            checked={f.confirm}
            onChange={(e) => setF({ ...f, confirm: e.target.checked })}
            required
          />
          Ho capito: le sedi e i server configurati ora verranno sostituiti da quelli del backup. La password
          di accesso e le impostazioni di questo server non cambiano.
        </label>
        <ActionResult result={result} />
        <button className="btn-primary" disabled={busy || !f.confirm}>
          <ArchiveRestore className="h-4 w-4" /> Ripristina
        </button>
      </form>
    </Card>
  );
}
