import { useState } from 'react';
import { Eye, MapPin, Trash2, Tv } from 'lucide-react';
import { api } from '../../api.js';
import { useData } from '../../data.jsx';
import { dateTime } from '../../format.js';
import { notifyToast } from '../../toast.jsx';
import { Card, CardHeader, Field, Segmented, StatusBadge } from '../../components/ui.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { CodeLine } from '../../components/CodeLine.jsx';
import { PasswordField } from '../../components/PasswordField.jsx';
import { QrCode } from '../../components/QrCode.jsx';
import { siteNames } from '../../sites.js';

const DURATIONS = [
  ['', 'Senza scadenza'],
  ['7', '7 giorni'],
  ['30', '30 giorni'],
  ['90', '90 giorni'],
  ['365', '1 anno'],
];

/**
 * Link di accesso dedicati e revocabili:
 *  - TV Wallboard (Kiosk a schermo intero senza sessione admin, non scade)
 *  - Tecnico sola lettura (tutte le sedi oppure limitato a una sola sede)
 *
 * @param {{ tokens: { id: string, scope: 'wallboard' | 'readonly', label: string, site: string | null, createdAt: string, expiresAt: string | null, lastUsedAt: string | null }[], onChange: () => void }} props
 */
export function ViewerTokensCard({ tokens = [], onChange }) {
  const { overview } = useData();
  const sites = siteNames(overview?.servers || []);
  const [scope, setScope] = useState(/** @type {'wallboard' | 'readonly'} */ ('wallboard'));
  const [label, setLabel] = useState('');
  const [site, setSite] = useState('');
  const [ttlDays, setTtlDays] = useState('');
  const [password, setPassword] = useState('');
  const [created, setCreated] = useState(
    /** @type {{ link: string, scope: string, label: string, site: string | null } | null} */ (null),
  );
  const [busy, result, run] = useAction();

  const create = (e) => {
    e.preventDefault();
    run(async () => {
      const res = await api.post('/access/viewers', {
        scope,
        label,
        site: scope === 'readonly' ? site || null : null,
        ttlDays: ttlDays ? Number(ttlDays) : null,
        password,
      });
      setCreated({
        link: res.link,
        scope: res.item.scope,
        label: res.item.label,
        site: res.item.site,
      });
      setLabel('');
      setPassword('');
      onChange();
      notifyToast('Link di accesso creato: copialo o inquadra il QR ora.');
      return 'Link generato: aprilo sulla TV o invialo al tecnico. Non verrà mostrato di nuovo.';
    });
  };

  const revoke = (item) =>
    run(async () => {
      await api.del(`/access/viewers/${item.id}`);
      if (created?.label === item.label) setCreated(null);
      onChange();
      notifyToast(`Link "${item.label}" revocato`, 'info');
      return `Link "${item.label}" revocato: l'accesso viene chiuso immediatamente.`;
    });

  return (
    <Card className="xl:col-span-2">
      <CardHeader
        icon={Tv}
        title="Accesso TV Wallboard & Tecnici (Sola Lettura)"
        subtitle="Link revocabili senza password amministratore, per monitor in ufficio o tecnici in sede"
        right={
          <StatusBadge
            status={tokens.length ? 'ok' : 'disabled'}
            label={tokens.length ? `${tokens.length} attivi` : 'Nessun link'}
          />
        }
      />
      <div className="grid gap-6 p-5 lg:grid-cols-2">
        {/* Creazione guidata nuovo link */}
        <form onSubmit={create} className="space-y-4">
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-fg">Tipo di accesso da generare</span>
            <Segmented
              label="Tipo di link di accesso"
              value={scope}
              onChange={(v) => setScope(v === 'readonly' ? 'readonly' : 'wallboard')}
              options={[
                ['wallboard', 'Monitor TV Wallboard'],
                ['readonly', 'Tecnico Sola Lettura'],
              ]}
            />
            <p className="text-xs text-muted">
              {scope === 'wallboard'
                ? 'Mostra solo la Modalità TV NOC a schermo intero, senza scadenza e senza alcun permesso amministrativo.'
                : 'Permette di consultare sedi, bay dischi, seriali e avvisi senza poter modificare o eliminare nulla.'}
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nome identificativo">
              <input
                className="input"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                maxLength={50}
                placeholder={scope === 'wallboard' ? 'Es. TV Sala Controllo' : 'Es. Tecnico Sede Milano'}
              />
            </Field>
            <Field label="Validità del link">
              <select
                className="input"
                value={ttlDays}
                onChange={(e) => setTtlDays(e.target.value)}
                aria-label="Validità del link"
              >
                {DURATIONS.map(([val, lbl]) => (
                  <option key={val || 'perm'} value={val}>
                    {lbl}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          {scope === 'readonly' && sites.length > 0 && (
            <Field
              label="Ambito visibile"
              hint="Puoi limitare questo tecnico a vedere soltanto una sede specifica"
            >
              <select
                className="input"
                value={site}
                onChange={(e) => setSite(e.target.value)}
                aria-label="Sede visibile per accesso tecnico"
              >
                <option value="">Tutte le sedi</option>
                {sites.map((s) => (
                  <option key={s} value={s}>
                    Solo sede: {s}
                  </option>
                ))}
              </select>
            </Field>
          )}

          <PasswordField
            value={password}
            onChange={setPassword}
            hint="Conferma password amministratore per emettere un nuovo link di accesso"
          />

          <ActionResult result={result} />
          <button type="submit" className="btn-primary text-xs" disabled={busy}>
            {scope === 'wallboard' ? <Tv className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {scope === 'wallboard' ? 'Genera link TV Wallboard' : 'Genera link Tecnico Sola Lettura'}
          </button>
        </form>

        {/* Destra: Link appena creato + QR + elenco link attivi */}
        <div className="space-y-4">
          {created && (
            <div className="rounded-2xl border border-accent/40 bg-accent/[0.06] p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-fg">
                  Link pronto · {created.label}
                  {created.site ? ` (${created.site})` : ''}
                </span>
                <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent-text">
                  Copialo adesso
                </span>
              </div>
              <CodeLine code={created.link} />
              <div className="mt-3 flex items-center gap-3">
                <div className="rounded-xl bg-white p-2">
                  <QrCode value={created.link} size={108} label={`QR ${created.label}`} />
                </div>
                <p className="text-xs leading-relaxed text-muted">
                  Aprilo sulla TV o inquadra il QR dal dispositivo del tecnico. Il token viene scambiato in un
                  cookie sicuro <span className="font-mono">HttpOnly</span> e scompare subito dalla barra
                  indirizzi.
                </p>
              </div>
            </div>
          )}

          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-faint">
              Link attivi ({tokens.length})
            </h3>
            {tokens.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-surface-2/30 px-4 py-6 text-center text-xs text-muted">
                Nessun link TV o Tecnico attivo. Creane uno a sinistra per monitorare da una TV o dare accesso
                in sola lettura.
              </div>
            ) : (
              <ul className="space-y-2">
                {tokens.map((t) => (
                  <li
                    key={t.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/50 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {t.scope === 'wallboard' ? (
                          <Tv className="h-3.5 w-3.5 text-accent-text" />
                        ) : (
                          <Eye className="h-3.5 w-3.5 text-info" />
                        )}
                        <span className="font-semibold text-fg">{t.label}</span>
                        <span className="rounded-full border border-line bg-surface-3 px-2 py-0.5 text-[10px] font-medium text-muted">
                          {t.scope === 'wallboard' ? 'TV Kiosk' : 'Sola lettura'}
                        </span>
                        {t.site && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-accent/35 bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent-text">
                            <MapPin className="h-2.5 w-2.5" /> {t.site}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[11px] text-faint">
                        Creato {dateTime(t.createdAt)}
                        {t.expiresAt ? ` · scade ${dateTime(t.expiresAt)}` : ' · senza scadenza'}
                        {t.lastUsedAt ? ` · usato ${dateTime(t.lastUsedAt)}` : ' · mai usato'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn-ghost shrink-0 px-2.5 py-1 text-xs text-crit hover:bg-crit/12"
                      disabled={busy}
                      onClick={() => revoke(t)}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Revoca
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}
