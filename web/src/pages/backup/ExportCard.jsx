import { useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '../../api.js';
import { Card, CardHeader, Field } from '../../components/ui.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { PasswordField } from '../../components/PasswordField.jsx';

export function ExportCard() {
  const [f, setF] = useState({ passphrase: '', repeat: '', password: '' });
  const [busy, result, run] = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      if (f.passphrase !== f.repeat) throw new Error('Le due passphrase non coincidono');
      const name = await api.download('/backup/export', { passphrase: f.passphrase, password: f.password });
      setF({ passphrase: '', repeat: '', password: '' });
      return `Backup scaricato: ${name}. Conservalo insieme alla passphrase, fuori da questo server.`;
    });
  };

  return (
    <Card>
      <CardHeader
        icon={Download}
        title="Scarica un backup"
        subtitle="Sedi, token degli agent e impostazioni"
      />
      <form onSubmit={submit} className="space-y-4 p-5">
        <p className="text-sm text-muted">
          Il file è cifrato con la passphrase che scegli qui: senza di essa non si può aprire né ripristinare.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Passphrase del backup" hint="Almeno 16 caratteri, 3 tipi diversi">
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={f.passphrase}
              onChange={set('passphrase')}
              required
            />
          </Field>
          <Field label="Ripeti la passphrase">
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={f.repeat}
              onChange={set('repeat')}
              required
            />
          </Field>
        </div>
        <PasswordField value={f.password} onChange={(password) => setF({ ...f, password })} />
        <ActionResult result={result} />
        <button className="btn-primary" disabled={busy}>
          <Download className="h-4 w-4" /> Scarica backup
        </button>
      </form>
    </Card>
  );
}
