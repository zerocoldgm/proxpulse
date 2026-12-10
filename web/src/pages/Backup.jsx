import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArchiveRestore,
  CalendarClock,
  CheckCircle2,
  CloudUpload,
  Download,
  Info,
  Mail,
  MoveRight,
  PlugZap,
  Play,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import { api } from '../api.js';
import { useData } from '../data.jsx';
import { bytes, dateTime } from '../format.js';
import { Card, CardHeader, Empty, Field, PageHeader, StatusBadge, Toggle } from '../components/ui.jsx';

function Message({ result }) {
  if (!result) return null;
  const Icon = result.ok ? CheckCircle2 : XCircle;
  return (
    <p
      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${result.ok ? 'border-ok/30 bg-ok/10 text-ok' : 'border-crit/30 bg-crit/10 text-crit'}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" /> {result.text}
    </p>
  );
}

/** Esegue un'azione del form mostrando l'esito; restituisce [busy, result, run]. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const run = async (fn) => {
    setBusy(true);
    setResult(null);
    try {
      setResult({ ok: true, text: await fn() });
    } catch (err) {
      setResult({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  };
  return [busy, result, run];
}

const PasswordField = ({ value, onChange }) => (
  <Field label="Password di accesso" hint="Richiesta di nuovo per le operazioni sui token delle sedi">
    <input
      className="input"
      type="password"
      autoComplete="current-password"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      required
    />
  </Field>
);

function ExportCard() {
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
        <Message result={result} />
        <button className="btn-primary" disabled={busy}>
          <Download className="h-4 w-4" /> Scarica backup
        </button>
      </form>
    </Card>
  );
}

function AutoCard({ auto }) {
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

function OffsiteCard({ offsite, autoEnabled, onSaved }) {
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
            <Message result={tested} />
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
        <Message result={saved} />
        <Message result={ran} />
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

function RestoreCard({ onRestored }) {
  const [file, setFile] = useState(null);
  const [f, setF] = useState({ passphrase: '', password: '', confirm: false });
  const [busy, result, run] = useAction();

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      if (!file) throw new Error('Scegli il file di backup (.ppbak)');
      if (file.size > 5 * 1024 * 1024)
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
        <Message result={result} />
        <button className="btn-primary" disabled={busy || !f.confirm}>
          <ArchiveRestore className="h-4 w-4" /> Ripristina
        </button>
      </form>
    </Card>
  );
}

function MoveCard({ current, onChange }) {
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
            <Message result={result} />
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
            <Message result={result} />
            <button className="btn-primary" disabled={busy}>
              <MoveRight className="h-4 w-4" /> Sposta gli agent
            </button>
          </form>
        )}
      </div>
    </Card>
  );
}

const STEPS = [
  'Scarica un backup qui sopra (o usa uno dei backup automatici) e conserva la passphrase.',
  'Crea la nuova VPS e copia il file sul server: scp proxpulse-….ppbak root@NUOVO-IP:',
  'Sulla nuova VPS: git clone …/proxpulse.git /opt/proxpulse e poi bash deploy/install-vps.sh --restore /root/proxpulse-….ppbak',
  'Stesso dominio: aggiorna il record DNS A con il nuovo IP. Dominio nuovo: usa "Sposta gli agent" qui sotto.',
  'Gli agent si ricollegano da soli entro pochi minuti: controlla che tutte le sedi siano online e spegni il vecchio server.',
];

export default function Backup() {
  const { refresh } = useData();
  const [info, setInfo] = useState(null);
  const load = useCallback(
    () =>
      api
        .get('/backup')
        .then(setInfo)
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <PageHeader
        title="Backup e migrazione"
        subtitle="Per cambiare server senza ricollegare i nodi delle sedi"
      />
      <Card className="mb-6">
        <CardHeader icon={Info} title="Come passare a un nuovo server" />
        <ol className="space-y-2 p-5 text-sm text-muted">
          {STEPS.map((step, i) => (
            <li key={step} className="flex gap-3">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-surface-3 text-[11px] font-semibold text-fg">
                {i + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        <p className="flex items-center gap-2 border-t border-line px-5 py-3 text-xs text-faint">
          <ShieldCheck className="h-3.5 w-3.5" /> Il backup contiene i token delle sedi: è cifrato
          (AES-256-GCM) e non si apre senza la passphrase.
        </p>
      </Card>
      <div className="grid gap-6 xl:grid-cols-2">
        <ExportCard />
        <AutoCard auto={info?.auto} />
        {info?.offsite && (
          <OffsiteCard offsite={info.offsite} autoEnabled={info.auto.enabled} onSaved={load} />
        )}
        <RestoreCard
          onRestored={() => {
            load();
            refresh();
          }}
        />
        <MoveCard current={info?.agentMoveTo} onChange={load} />
      </div>
    </>
  );
}
