import { useState } from 'react';
import { MoveRight } from 'lucide-react';
import { api } from '../../api.js';
import { Card, CardHeader, Field } from '../../components/ui.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { PasswordField } from '../../components/PasswordField.jsx';

export function MoveCard({ current, onChange }) {
  const [f, setF] = useState({ url: '', password: '' });
  const [busy, result, run] = useAction();

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      await api.put('/backup/agent-move', f);
      setF({ url: '', password: '' });
      onChange();
      return 'Fatto: al prossimo invio ogni agent prova il nuovo indirizzo e, se risponde, lo usa da lì in poi.';
    });
  };
  const cancel = () =>
    run(async () => {
      await api.del('/backup/agent-move');
      onChange();
      return 'Spostamento annullato.';
    });

  return (
    <Card>
      <CardHeader
        icon={MoveRight}
        title="Sposta gli agent su un nuovo indirizzo"
        subtitle="Solo se cambia il dominio di ProxPulse"
      />
      <div className="space-y-4 p-5">
        <p className="text-sm text-muted">
          Se il nuovo server ha <span className="text-fg">lo stesso dominio</span>, non serve: basta
          aggiornare il record DNS e gli agent si ricollegano da soli. Se invece il dominio cambia, prima
          ripristina il backup sul nuovo server, poi indica qui il suo indirizzo: gli agent si spostano da
          soli, senza toccare i nodi.
        </p>
        {current ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-info/30 bg-info/10 px-4 py-3 text-sm text-info">
              Gli agent vengono indirizzati verso <span className="font-mono">{current}</span>. Quando nel
              nuovo server tutte le sedi risultano collegate, questo server si può spegnere.
            </div>
            <ActionResult result={result} />
            <button className="btn-ghost" onClick={cancel} disabled={busy}>
              Annulla lo spostamento
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <Field
              label="Nuovo indirizzo di ProxPulse"
              hint="Deve essere HTTPS e già funzionante con il backup ripristinato"
            >
              <input
                className="input font-mono"
                value={f.url}
                onChange={(e) => setF({ ...f, url: e.target.value })}
                placeholder="https://proxpulse.nuovodominio.it"
                required
              />
            </Field>
            <PasswordField value={f.password} onChange={(password) => setF({ ...f, password })} />
            <ActionResult result={result} />
            <button className="btn-primary" disabled={busy}>
              <MoveRight className="h-4 w-4" /> Sposta gli agent
            </button>
          </form>
        )}
      </div>
    </Card>
  );
}
