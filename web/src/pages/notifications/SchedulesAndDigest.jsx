import { useState } from 'react';
import { CalendarClock, FileBarChart2, Plus, Send, Trash2 } from 'lucide-react';
import { api, errorText } from '../../api.js';
import { notifyToast } from '../../toast.jsx';
import { useData } from '../../data.jsx';
import { Card, CardHeader, Field, Toggle } from '../../components/ui.jsx';
import { ActionResult } from '../../components/feedback.jsx';

/** @type {Array<[number, string]>} */
const WEEKDAYS = [
  [1, 'Lun'],
  [2, 'Mar'],
  [3, 'Mer'],
  [4, 'Gio'],
  [5, 'Ven'],
  [6, 'Sab'],
  [0, 'Dom'],
];

const DAY_LABEL = Object.fromEntries(WEEKDAYS);

/**
 * Scheda Riepilogo settimanale automatico (Executive Digest):
 * si integra direttamente nello stato `rules.digest` della pagina Notifiche + pulsante prova 1-clic.
 */
export function WeeklyDigestCard({ digest, onChange, hasActiveChannel }) {
  const [testing, setTesting] = useState(false);
  const [testOutcome, setTestOutcome] = useState(
    /** @type {import('../../components/feedback.jsx').Outcome | null} */ (null),
  );

  const sendTestDigest = async () => {
    setTesting(true);
    setTestOutcome(null);
    try {
      const res = await api.post('/notifications/digest/test', {});
      setTestOutcome({
        ok: true,
        text: `Riepilogo di prova inviato su ${res.sent}/${res.total} ${res.total === 1 ? 'canale attivo' : 'canali attivi'}.`,
      });
      notifyToast('Riepilogo settimanale inviato');
    } catch (err) {
      setTestOutcome({ ok: false, text: errorText(err) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader
        icon={FileBarChart2}
        title="Riepilogo settimanale automatico"
        subtitle="Un report sintetico (salute globale, uptime SLA, dischi, RAID e certificati) sui canali attivi"
      />
      <div className="space-y-4 p-5 text-xs">
        <div
          className={`rounded-xl border p-3.5 transition-colors ${
            digest.enabled ? 'border-accent/45 bg-accent/[0.06]' : 'border-line bg-surface-2/40'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-fg">Invia automaticamente ogni settimana</span>
            <Toggle
              checked={Boolean(digest.enabled)}
              onChange={(v) => onChange({ ...digest, enabled: v })}
              label={digest.enabled ? 'Attivo' : 'Spento'}
            />
          </div>
          <p className="mt-1 text-muted">
            Calcolato sul server centrale ProxPulse (0% carico sui server Proxmox). Ideale il lunedì mattina
            per iniziare la settimana con un colpo d’occhio completo.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <div>
            <div className="mb-1.5 font-medium text-muted">Giorno di invio</div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Giorno riepilogo settimanale">
              {WEEKDAYS.map(([d, label]) => {
                const active = Number(digest.weekday ?? 1) === d;
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChange({ ...digest, weekday: d })}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                      active
                        ? 'border-[#2563eb] bg-[#2563eb] text-white'
                        : 'border-line bg-surface-2 text-muted hover:border-line-strong hover:text-fg'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          <Field label="Orario (Roma)">
            <input
              type="time"
              className="input font-mono text-xs"
              value={digest.time || '08:30'}
              onChange={(e) => onChange({ ...digest, time: e.target.value })}
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/70 pt-3">
          <button
            type="button"
            className="btn-ghost py-1.5 text-xs"
            onClick={sendTestDigest}
            disabled={testing || !hasActiveChannel}
            title={
              hasActiveChannel
                ? 'Invia subito un riepilogo di prova sui canali già salvati e attivi'
                : 'Attiva e salva prima almeno un canale (Telegram, Email o Webhook)'
            }
          >
            <Send className="h-3.5 w-3.5" />
            {testing ? 'Invio in corso…' : 'Invia riepilogo di prova'}
          </button>
          <ActionResult inline result={testOutcome} />
        </div>
      </div>
    </Card>
  );
}

/**
 * Gestione finestre di manutenzione ricorrenti (es. ogni domenica 02:00-05:00 su una sede o tutta la flotta).
 * Nota: resa con `<div>` (non `<form>`) perché vive nella pagina Notifiche che usa già un `<form>`.
 */
export function RecurringMaintenanceCard({ schedules = [], onChange }) {
  const { overview } = useData();
  const servers = overview?.servers || [];
  const sites = [...new Set(servers.map((s) => s.site).filter(Boolean))].sort();
  const serverNameById = new Map(servers.map((s) => [s.id, s.site ? `${s.site} · ${s.name}` : s.name]));

  const [label, setLabel] = useState('');
  const [scope, setScope] = useState('all');
  const [target, setTarget] = useState('');
  const [days, setDays] = useState([0]);
  const [from, setFrom] = useState('02:00');
  const [to, setTo] = useState('05:00');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const toggleDay = (d) =>
    setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort((a, b) => a - b)));

  const handleScope = (nextScope) => {
    setScope(nextScope);
    if (nextScope === 'site') setTarget(sites[0] || '');
    else if (nextScope === 'server') setTarget(servers[0]?.id || '');
    else setTarget('');
  };

  const add = async () => {
    setBusy(true);
    setErr('');
    try {
      await api.post('/maintenance/schedules', {
        label: label.trim() || 'Manutenzione programmata',
        scope,
        target: scope === 'all' ? '' : target,
        days,
        from,
        to,
      });
      setLabel('');
      notifyToast('Finestra ricorrente aggiunta');
      await onChange();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id) => {
    setBusy(true);
    setErr('');
    try {
      await api.del(`/maintenance/schedules/${id}`);
      notifyToast('Finestra ricorrente rimossa');
      await onChange();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const scopeLabel = (sc) => {
    if (sc.scope === 'all') return 'Tutta la flotta';
    if (sc.scope === 'site') return `Sede ${sc.target}`;
    return serverNameById.get(sc.target) || `Server ${sc.target}`;
  };

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader
        icon={CalendarClock}
        title="Finestre di manutenzione ricorrenti"
        subtitle="Silenzia automaticamente le notifiche durante backup notturni o riavvii programmati"
      />
      <div className="space-y-4 p-5 text-xs">
        {schedules.length > 0 ? (
          <ul className="space-y-2">
            {schedules.map((sc) => (
              <li
                key={sc.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/60 px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-fg">{sc.label}</div>
                  <div className="mt-0.5 text-muted">
                    <span className="font-medium text-accent-text">{scopeLabel(sc)}</span> ·{' '}
                    {(sc.days || []).map((d) => DAY_LABEL[d] ?? d).join(', ')} ·{' '}
                    <span className="font-mono text-fg">
                      {sc.from}–{sc.to}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => remove(sc.id)}
                  disabled={busy}
                  aria-label={`Elimina finestra ${sc.label}`}
                  className="btn-ghost px-2 py-1 text-crit hover:bg-crit/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-line bg-surface-2/30 px-3.5 py-3 text-muted">
            Nessuna finestra ricorrente programmata: aggiungine una sotto per i riavvii o backup notturni.
          </p>
        )}

        {/* Aggiunta rapida nuova finestra ricorrente */}
        <div className="space-y-3 rounded-xl border border-line bg-surface-2/40 p-3.5">
          <div className="font-semibold text-fg">Nuova finestra ricorrente</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Descrizione">
              <input
                className="input text-xs"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Es. Riavvii domenicali"
                maxLength={60}
              />
            </Field>
            <Field label="Ambito">
              <select className="input text-xs" value={scope} onChange={(e) => handleScope(e.target.value)}>
                <option value="all">Tutta la flotta</option>
                {sites.length > 0 && <option value="site">Una sede specifica</option>}
                {servers.length > 0 && <option value="server">Un server specifico</option>}
              </select>
            </Field>
          </div>

          {scope === 'site' && sites.length > 0 && (
            <Field label="Sede">
              <select className="input text-xs" value={target} onChange={(e) => setTarget(e.target.value)}>
                {sites.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </Field>
          )}

          {scope === 'server' && servers.length > 0 && (
            <Field label="Server">
              <select className="input text-xs" value={target} onChange={(e) => setTarget(e.target.value)}>
                {servers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.site ? `${s.site} · ${s.name}` : s.name}
                  </option>
                ))}
              </select>
            </Field>
          )}

          <div>
            <div className="mb-1.5 font-medium text-muted">Giorni della settimana</div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Giorni finestra manutenzione">
              {WEEKDAYS.map(([d, dLabel]) => {
                const active = days.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleDay(d)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                      active
                        ? 'border-[#2563eb] bg-[#2563eb] text-white'
                        : 'border-line bg-surface-2 text-muted hover:border-line-strong hover:text-fg'
                    }`}
                  >
                    {dLabel}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Dalle">
              <input
                type="time"
                className="input font-mono text-xs"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </Field>
            <Field label="Alle (supporta anche oltre mezzanotte)">
              <input
                type="time"
                className="input font-mono text-xs"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </Field>
          </div>

          {err && (
            <p role="alert" className="text-xs text-crit">
              {err}
            </p>
          )}

          <button type="button" className="btn-ghost py-1.5 text-xs" onClick={add} disabled={busy}>
            <Plus className="h-3.5 w-3.5" /> Aggiungi finestra
          </button>
        </div>
      </div>
    </Card>
  );
}
