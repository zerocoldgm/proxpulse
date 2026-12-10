import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, CloudUpload, Mail, PlugZap, Play, XCircle } from 'lucide-react';
import { api } from '../../api.js';
import { dateTime } from '../../format.js';
import { Card, CardHeader, Field, StatusBadge, Toggle } from '../../components/ui.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';

/** Esito dell'ultima copia su una destinazione. */
function CopyState({ state }) {
  if (!state) return <p className="text-xs text-faint">Nessuna copia ancora.</p>;
  if (state.lastError)
    return (
      <p className="flex items-start gap-1.5 text-xs text-crit">
        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        {dateTime(state.lastErrorAt)}: {state.lastError}
      </p>
    );
  return (
    <p className="flex items-center gap-1.5 text-xs text-ok">
      <CheckCircle2 className="h-3.5 w-3.5" /> Ultima copia {dateTime(state.lastOkAt)} ({state.lastFile})
    </p>
  );
}

export function OffsiteCard({ offsite, autoEnabled, onSaved }) {
  const [form, setForm] = useState(offsite);
  const [password, setPassword] = useState('');
  const [saving, saved, runSave] = useAction();
  const [testing, tested, runTest] = useAction();
  const [running, ran, runNow] = useAction();
  const setW = (k) => (e) =>
    setForm({ ...form, webdav: { ...form.webdav, [k]: e?.target ? e.target.value : e } });
  const setE = (k) => (v) => setForm({ ...form, email: { ...form.email, [k]: v } });
  const webdav = () => ({ ...form.webdav, keep: Number(form.webdav.keep), password });

  const save = (e) => {
    e.preventDefault();
    runSave(async () => {
      const res = await api.put('/backup/offsite', { webdav: webdav(), email: form.email });
      setForm(res.offsite);
      setPassword('');
      onSaved();
      return 'Impostazioni salvate: la copia parte a ogni backup automatico.';
    });
  };
  const test = () =>
    runTest(async () => {
      await api.post('/backup/offsite/test', { webdav: webdav() });
      return 'Collegamento riuscito: ProxPulse può scrivere nella cartella.';
    });
  const now = () =>
    runNow(async () => {
      const res = await api.post('/backup/run');
      onSaved();
      const failed = Object.entries(res.offsite).filter(([, r]) => !r.ok);
      if (failed.length)
        throw new Error(
          `Backup ${res.name} creato, ma la copia non è riuscita: ${failed.map(([, r]) => r.error).join('; ')}`,
        );
      const where = Object.keys(res.offsite).map((d) => (d === 'webdav' ? 'WebDAV' : 'email'));
      return where.length
        ? `Backup ${res.name} creato e copiato (${where.join(' ed ')}).`
        : `Backup ${res.name} creato. Nessuna copia esterna attiva.`;
    });

  return (
    <Card className="xl:col-span-2">
      <CardHeader
        icon={CloudUpload}
        title="Copia esterna dei backup"
        subtitle="Se la VPS si perde, i backup restano al sicuro altrove"
        right={
          <StatusBadge
            status={form.webdav.enabled || form.email.enabled ? 'ok' : 'warning'}
            label={form.webdav.enabled || form.email.enabled ? 'Attiva' : 'Non attiva'}
          />
        }
      />
      <form onSubmit={save} className="space-y-5 p-5">
        {!autoEnabled && (
          <p className="rounded-xl border border-warn/30 bg-warn/10 px-4 py-3 text-sm text-warn">
            I backup automatici sono disattivati: la copia esterna parte solo dopo un backup automatico.
          </p>
        )}
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h4 className="flex items-center gap-2 text-sm font-semibold">
                <PlugZap className="h-4 w-4 text-muted" /> Cartella WebDAV
              </h4>
              <Toggle checked={form.webdav.enabled} onChange={setW('enabled')} label="Attiva" />
            </div>
            <p className="text-xs text-muted">
              Consigliata una <span className="text-fg">Hetzner Storage Box</span> (pochi euro al mese): nella
              Hetzner Console crea un sub-account con accesso a una sola cartella e attiva “WebDAV”. Va bene
              anche Nextcloud o un NAS raggiungibile da internet.
            </p>
            <Field label="Indirizzo" hint="Es. https://u123456-sub1.your-storagebox.de/">
              <input
                className="input font-mono text-xs"
                value={form.webdav.url}
                onChange={setW('url')}
                placeholder="https://u123456-sub1.your-storagebox.de/"
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Utente">
                <input
                  className="input"
                  value={form.webdav.user}
                  onChange={setW('user')}
                  autoComplete="off"
                />
              </Field>
              <Field label="Password">
                <input
                  className="input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={form.webdav.hasSecret ? '•••••••• (salvata)' : ''}
                  autoComplete="new-password"
                />
              </Field>
            </div>
            <Field label="Copie da conservare nella cartella">
              <input
                className="input"
                type="number"
                min="1"
                max="365"
                value={form.webdav.keep}
                onChange={setW('keep')}
              />
            </Field>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn-ghost" onClick={test} disabled={testing}>
                <PlugZap className="h-4 w-4" /> Prova collegamento
              </button>
            </div>
            <ActionResult result={tested} />
            {form.webdav.enabled && <CopyState state={offsite.state?.webdav} />}
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h4 className="flex items-center gap-2 text-sm font-semibold">
                <Mail className="h-4 w-4 text-muted" /> Email con allegato
              </h4>
              <Toggle checked={form.email.enabled} onChange={setE('enabled')} label="Attiva" />
            </div>
            <p className="text-xs text-muted">
              Il backup arriva in allegato ai destinatari del canale Email. È piccolo (pochi KB) e cifrato.
            </p>
            {!offsite.emailReady && (
              <p className="text-xs text-warn">
                Prima configura il server di posta nella pagina{' '}
                <Link to="/notifications" className="underline">
                  Notifiche
                </Link>
                .
              </p>
            )}
            <Field label="Frequenza">
              <select
                className="input"
                value={form.email.everyDays}
                onChange={(e) => setE('everyDays')(Number(e.target.value))}
              >
                <option value={1}>Ogni giorno</option>
                <option value={7}>Ogni settimana</option>
              </select>
            </Field>
            {form.email.enabled && <CopyState state={offsite.state?.email} />}
          </div>
        </div>
        <ActionResult result={saved} />
        <ActionResult result={ran} />
        <div className="flex flex-wrap gap-3 border-t border-line pt-4">
          <button className="btn-primary" disabled={saving}>
            Salva
          </button>
          <button type="button" className="btn-ghost" onClick={now} disabled={running || !autoEnabled}>
            <Play className="h-4 w-4" /> {running ? 'Backup in corso…' : 'Esegui un backup adesso'}
          </button>
        </div>
        <p className="text-[11px] text-faint">
          Per ripristinare serve la passphrase dei backup (BACKUP_PASSPHRASE): tienila in un posto sicuro,
          separata dai file. Consigliato anche il backup della VPS offerto da Hetzner.
        </p>
      </form>
    </Card>
  );
}
