import { useState } from 'react';
import { Gauge, RotateCcw, Save, ShieldCheck, Thermometer } from 'lucide-react';
import { api } from '../../api.js';
import { useData } from '../../data.jsx';
import { notifyToast } from '../../toast.jsx';
import { Card, CardHeader, Field } from '../../components/ui.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { useApi } from '../../useApi.jsx';

const FLAPPING_OPTIONS = [
  [1, 'Immediato (1x)', 'Avvisa alla prima lettura fuori soglia'],
  [2, 'Anti-rumore (2x)', 'Consigliato: 2 letture di fila'],
  [3, 'Rilassato (3x)', '3 letture di fila per sedi instabili'],
];

/**
 * Pannello visuale per personalizzare tutte le soglie di allerta e la guardia anti-flapping
 * direttamente dalla dashboard senza modificare .env né riavviare la VPS.
 */
export function ThresholdsCard() {
  const { refresh } = useData();
  const { data, reload } = useApi('/thresholds');
  const [edited, setEdited] = useState(/** @type {Record<string, any> | null} */ (null));
  const [busy, result, run] = useAction();

  if (!data) return null;
  const vals = edited ?? data.thresholds;
  const presets = data.presets || {};

  const setNum = (key) => (e) => setEdited({ ...vals, [key]: e.target.value });
  const applyPreset = (presetValues) => setEdited({ ...vals, ...presetValues });

  const save = (e) => {
    e.preventDefault();
    run(async () => {
      await api.put('/thresholds', vals);
      setEdited(null);
      await reload();
      refresh();
      notifyToast('Soglie e guardia anti-flapping aggiornate');
      return 'Soglie salvate e applicate subito a tutti i server.';
    });
  };

  const reset = () =>
    run(async () => {
      await api.post('/thresholds/reset', {});
      setEdited(null);
      await reload();
      refresh();
      notifyToast('Soglie ripristinate ai valori predefiniti', 'info');
      return 'Soglie ripristinate ai valori predefiniti.';
    });

  return (
    <Card>
      <CardHeader
        icon={Gauge}
        title="Soglie di allerta e guardia anti-flapping"
        subtitle="Decidi quando scattano gli avvisi su dischi, spazio, certificati e backup — senza toccare .env"
        right={
          <button type="button" className="btn-ghost py-1 text-xs" onClick={reset} disabled={busy}>
            <RotateCcw className="h-3.5 w-3.5" /> Predefiniti
          </button>
        }
      />
      <form onSubmit={save} className="space-y-5 p-5">
        {/* Preset rapidi 1 clic */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-fg">Profilo rapido consigliato</div>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {Object.entries(presets).map(([id, p]) => {
              const active = Object.entries(p.values).every(([k, v]) => Number(vals[k]) === Number(v));
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => applyPreset(p.values)}
                  className={`rounded-xl border p-3 text-left transition ${
                    active
                      ? 'border-accent/60 bg-accent/12 shadow-[0_0_0_1px_rgb(59_130_246/0.35)]'
                      : 'border-line bg-surface-2/40 hover:border-line-strong'
                  }`}
                >
                  <div className="text-xs font-bold text-fg">{p.label}</div>
                  <div className="mt-0.5 text-[11px] text-muted">{p.description}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Guardia Anti-Flapping */}
        <div className="rounded-2xl border border-line bg-surface-2/40 p-4">
          <div className="mb-2 flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" />
            <div>
              <div className="text-xs font-bold text-fg">Guardia anti-flapping (anti-tempesta notifiche)</div>
              <p className="mt-0.5 text-[11px] text-muted">
                Gli avvisi di attenzione su temperatura, spazio o rete richiedono letture consecutive prima di
                notificarti. I guasti critici (disco guasto, RAID degradato, server offline) scattano sempre
                all'istante.
              </p>
            </div>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-3" role="group" aria-label="Sensibilità anti-flapping">
            {FLAPPING_OPTIONS.map(([n, label, desc]) => {
              const on = Number(vals.flappingChecks || 2) === n;
              return (
                <button
                  key={n}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setEdited({ ...vals, flappingChecks: n })}
                  className={`rounded-xl border px-3 py-2 text-left transition ${
                    on
                      ? 'border-[#2563eb] bg-[#2563eb]/18 text-fg'
                      : 'border-line bg-surface text-muted hover:border-line-strong hover:text-fg'
                  }`}
                >
                  <div className="text-xs font-semibold">{label}</div>
                  <div className="text-[10px] text-muted">{desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Griglia parametri numerici chiari */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-2.5 rounded-xl border border-line bg-surface-2/30 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-fg">
              <Thermometer className="h-3.5 w-3.5 text-warn" /> Temperatura dischi (°C)
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Attenzione">
                <input
                  type="number"
                  min={30}
                  max={90}
                  className="input font-mono text-xs"
                  value={vals.diskTempWarn}
                  onChange={setNum('diskTempWarn')}
                />
              </Field>
              <Field label="Critica">
                <input
                  type="number"
                  min={40}
                  max={110}
                  className="input font-mono text-xs"
                  value={vals.diskTempCrit}
                  onChange={setNum('diskTempCrit')}
                />
              </Field>
            </div>
          </div>

          <div className="space-y-2.5 rounded-xl border border-line bg-surface-2/30 p-3.5">
            <div className="text-xs font-semibold text-fg">Spazio storage / ZFS (%)</div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Attenzione">
                <input
                  type="number"
                  min={50}
                  max={98}
                  className="input font-mono text-xs"
                  value={vals.storageWarn}
                  onChange={setNum('storageWarn')}
                />
              </Field>
              <Field label="Critico">
                <input
                  type="number"
                  min={60}
                  max={100}
                  className="input font-mono text-xs"
                  value={vals.storageCrit}
                  onChange={setNum('storageCrit')}
                />
              </Field>
            </div>
          </div>

          <div className="space-y-2.5 rounded-xl border border-line bg-surface-2/30 p-3.5">
            <div className="text-xs font-semibold text-fg">Vita residua SSD (%)</div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Attenzione ≤">
                <input
                  type="number"
                  min={5}
                  max={80}
                  className="input font-mono text-xs"
                  value={vals.wearoutWarn}
                  onChange={setNum('wearoutWarn')}
                />
              </Field>
              <Field label="Critica ≤">
                <input
                  type="number"
                  min={0}
                  max={50}
                  className="input font-mono text-xs"
                  value={vals.wearoutCrit}
                  onChange={setNum('wearoutCrit')}
                />
              </Field>
            </div>
          </div>

          <div className="space-y-2.5 rounded-xl border border-line bg-surface-2/30 p-3.5">
            <div className="text-xs font-semibold text-fg">Certificati TLS (giorni prima)</div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Attenzione">
                <input
                  type="number"
                  min={3}
                  max={180}
                  className="input font-mono text-xs"
                  value={vals.certWarnDays}
                  onChange={setNum('certWarnDays')}
                />
              </Field>
              <Field label="Critica">
                <input
                  type="number"
                  min={1}
                  max={60}
                  className="input font-mono text-xs"
                  value={vals.certCritDays}
                  onChange={setNum('certCritDays')}
                />
              </Field>
            </div>
          </div>

          <div className="space-y-2.5 rounded-xl border border-line bg-surface-2/30 p-3.5">
            <div className="text-xs font-semibold text-fg">Età backup VM / CT (ore)</div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Attenzione">
                <input
                  type="number"
                  min={6}
                  max={720}
                  className="input font-mono text-xs"
                  value={vals.guestBackupWarnHours}
                  onChange={setNum('guestBackupWarnHours')}
                />
              </Field>
              <Field label="Critica">
                <input
                  type="number"
                  min={12}
                  max={2160}
                  className="input font-mono text-xs"
                  value={vals.guestBackupCritHours}
                  onChange={setNum('guestBackupCritHours')}
                />
              </Field>
            </div>
          </div>

          <div className="space-y-2.5 rounded-xl border border-line bg-surface-2/30 p-3.5">
            <div className="text-xs font-semibold text-fg">Previsione riempimento</div>
            <Field label="Avvisa se pieno entro (giorni)">
              <input
                type="number"
                min={1}
                max={90}
                className="input font-mono text-xs"
                value={vals.forecastDays}
                onChange={setNum('forecastDays')}
              />
            </Field>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" className="btn-primary text-xs" disabled={busy}>
            <Save className="h-3.5 w-3.5" /> Salva soglie
          </button>
          <ActionResult inline result={result} />
        </div>
      </form>
    </Card>
  );
}
