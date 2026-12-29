import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, FileSignature, MapPin, Plus, Send, Sparkles } from 'lucide-react';
import { useApi } from '../../useApi.jsx';
import { Card } from '../../components/ui.jsx';

/**
 * Guida visuale "Primi 3 Passi" mostrata su una VPS appena installata (prima di collegare il primo server).
 * Verifica automaticamente in tempo reale chiave Ed25519 e canali di notifica così l'utente parte con il
 * piede giusto prima di installare gli agent sui server Proxmox delle sedi.
 *
 * @param {{ onNewSite: () => void, onNewServer: () => void, readOnly?: boolean }} props
 */
export function FirstRunWizard({ onNewSite, onNewServer, readOnly = false }) {
  const { data: agentsData } = useApi(readOnly ? null : '/agents');
  const { data: notifyData } = useApi(readOnly ? null : '/notifications');

  const keyArmed = Boolean(agentsData?.signing?.key && agentsData?.signing?.signed);
  const notifyReady = Boolean(
    notifyData?.settings && ['telegram', 'email', 'webhook'].some((ch) => notifyData.settings[ch]?.enabled),
  );
  const completedCount = (keyArmed ? 1 : 0) + (notifyReady ? 1 : 0);

  if (readOnly) {
    return (
      <Card className="p-8 text-center">
        <p className="text-sm text-muted">Nessun server collegato al momento su questa vista.</p>
      </Card>
    );
  }

  return (
    <section aria-label="Configurazione iniziale guidata" className="space-y-5">
      <Card className="relative overflow-hidden p-6 sm:p-8">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#2563eb] via-[#38bdf8] to-[#2563eb]"
        />
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#3b82f6] to-[#1d4ed8] text-white shadow-[0_8px_22px_-6px_rgb(37_99_235/0.75)]">
              <Sparkles className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-tight text-fg sm:text-xl">
                Benvenuto su ProxPulse · Primi 3 passi
              </h2>
              <p className="mt-1 max-w-2xl text-sm text-muted">
                Completa questi 3 passaggi veloci prima di distribuire gli agent nelle tue sedi: avrai
                aggiornamenti remoti sicuri, avvisi immediati e tutti i Proxmox visibili in 2 minuti.
              </p>
            </div>
          </div>
          <span className="rounded-full border border-accent/35 bg-accent/10 px-3 py-1 font-mono text-xs font-semibold text-accent-text">
            {completedCount}/3 completati
          </span>
        </div>

        <div className="mt-6 grid gap-4 lg:grid-cols-3">
          {/* Passo 1: Arma chiave Ed25519 prima del primo agent */}
          <div
            className={`flex flex-col justify-between gap-4 rounded-2xl border p-5 transition ${
              keyArmed ? 'border-ok/40 bg-ok/[0.05]' : 'border-accent/40 bg-accent/[0.05]'
            }`}
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-accent-text">
                  {keyArmed ? (
                    <CheckCircle2 className="h-4 w-4 text-ok" />
                  ) : (
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-accent-2 text-[11px] text-white">
                      1
                    </span>
                  )}
                  Passo 1
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    keyArmed ? 'bg-ok/15 text-ok' : 'bg-accent/15 text-accent-text'
                  }`}
                >
                  {keyArmed ? 'Pronto' : 'Consigliato prima'}
                </span>
              </div>
              <div className="flex items-center gap-2 text-sm font-bold text-fg">
                <FileSignature className="h-4 w-4 text-accent-text" />
                Arma aggiornamenti sicuri Agent
              </div>
              <p className="text-xs leading-relaxed text-muted">
                Genera in 1 clic la tua chiave Ed25519 dal browser: così ogni Proxmox che collegherai potrà
                aggiornarsi dal pannello senza più rientrare in SSH.
              </p>
            </div>
            <Link
              to="/agents"
              className={
                keyArmed
                  ? 'btn-ghost w-full justify-center text-xs'
                  : 'btn-primary w-full justify-center text-xs'
              }
            >
              {keyArmed ? 'Gestisci chiave Agent' : 'Arma chiave in 1 clic'}{' '}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {/* Passo 2: Attiva Telegram o Email */}
          <div
            className={`flex flex-col justify-between gap-4 rounded-2xl border p-5 transition ${
              notifyReady ? 'border-ok/40 bg-ok/[0.05]' : 'border-line bg-surface-2/40'
            }`}
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-fg">
                  {notifyReady ? (
                    <CheckCircle2 className="h-4 w-4 text-ok" />
                  ) : (
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-surface-3 text-[11px] text-fg">
                      2
                    </span>
                  )}
                  Passo 2
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    notifyReady ? 'bg-ok/15 text-ok' : 'bg-surface-3 text-muted'
                  }`}
                >
                  {notifyReady ? 'Attivo' : 'Opzionale'}
                </span>
              </div>
              <div className="flex items-center gap-2 text-sm font-bold text-fg">
                <Send className="h-4 w-4 text-info" />
                Attiva avvisi Telegram o Email
              </div>
              <p className="text-xs leading-relaxed text-muted">
                Ricevi subito un messaggio sul telefono se un server va offline, un disco SMART si guasta o un
                array RAID si degrada.
              </p>
            </div>
            <Link to="/notifications" className="btn-ghost w-full justify-center text-xs">
              {notifyReady ? 'Controlla notifiche' : 'Configura notifiche'}{' '}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {/* Passo 3: Collega la prima sede */}
          <div className="flex flex-col justify-between gap-4 rounded-2xl border border-line bg-surface-2/40 p-5">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-fg">
                  <span className="grid h-5 w-5 place-items-center rounded-full bg-surface-3 text-[11px] text-fg">
                    3
                  </span>
                  Passo 3
                </span>
                <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[10px] font-semibold text-muted">
                  1 comando per sede
                </span>
              </div>
              <div className="flex items-center gap-2 text-sm font-bold text-fg">
                <MapPin className="h-4 w-4 text-ok" />
                Collega la tua prima sede
              </div>
              <p className="text-xs leading-relaxed text-muted">
                Crea la prima sede e ottieni un solo comando da incollare sui server Proxmox VE e Backup
                Server: si riconoscono e compaiono da soli.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary flex-1 justify-center text-xs" onClick={onNewSite}>
                <MapPin className="h-3.5 w-3.5" /> Nuova sede
              </button>
              <button type="button" className="btn-ghost justify-center text-xs" onClick={onNewServer}>
                <Plus className="h-3.5 w-3.5" /> Singolo
              </button>
            </div>
          </div>
        </div>
      </Card>
    </section>
  );
}
