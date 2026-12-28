import { useState } from 'react';
import { ArrowRight, MapPin, Server, Sparkles } from 'lucide-react';
import { Drawer } from './Drawer.jsx';
import SiteEnrollModal from './SiteEnrollModal.jsx';
import AgentModal from './AgentModal.jsx';
import { ServerForm } from '../pages/settings/ServerForm.jsx';
import { useData } from '../data.jsx';
import { siteNames } from '../sites.js';

/**
 * Wizard unificato "+ Aggiungi" accessibile da qualsiasi pagina (barra superiore, Panoramica, Sedi):
 * permette di collegare un'intera sede in 2 passaggi oppure aggiungere un singolo server.
 *
 * @param {{
 *   initialMode?: 'choose' | 'site' | 'server',
 *   initialSite?: string,
 *   onClose: () => void,
 *   onChanged?: () => void,
 * }} props
 */
export default function QuickAddModal({ initialMode = 'choose', initialSite = '', onClose, onChanged }) {
  const { overview, refresh } = useData();
  const [step, setStep] = useState(/** @type {'choose' | 'site' | 'server'} */ (initialMode));
  const [agentFor, setAgentFor] = useState(/** @type {any} */ (null));

  const sites = siteNames(overview?.servers || []);

  const done = () => {
    onChanged?.();
    refresh();
    onClose();
  };

  if (agentFor) {
    return (
      <AgentModal
        server={agentFor}
        onClose={() => {
          setAgentFor(null);
          done();
        }}
      />
    );
  }

  if (step === 'site') {
    return <SiteEnrollModal initialSite={initialSite} sites={sites} onChanged={onChanged} onClose={done} />;
  }

  if (step === 'server') {
    return (
      <ServerForm
        initial={initialSite ? { site: initialSite } : {}}
        sites={sites}
        onClose={onClose}
        onSaved={(created) => {
          onChanged?.();
          if (created?.mode === 'agent') {
            setAgentFor(created);
          } else {
            refresh();
            onClose();
          }
        }}
      />
    );
  }

  return (
    <Drawer
      title="Aggiungi a ProxPulse"
      subtitle="Scegli come vuoi collegare i tuoi server Proxmox"
      onClose={onClose}
      footer={
        <div className="flex w-full justify-end">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Annulla
          </button>
        </div>
      }
    >
      <div className="space-y-3.5 pt-1">
        <button
          type="button"
          onClick={() => setStep('site')}
          className="group relative flex w-full items-start gap-4 rounded-2xl border border-accent/45 bg-gradient-to-br from-accent/15 via-surface-2 to-surface p-5 text-left transition hover:border-accent hover:shadow-[0_12px_32px_-12px_rgb(37_99_235/0.5)]"
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#3b82f6] to-[#1d4ed8] text-white shadow-[0_8px_20px_-6px_rgb(37_99_235/0.65)]">
            <MapPin className="h-6 w-6" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base font-semibold text-fg">Nuova sede (comando unico)</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#2563eb] px-2 py-0.5 text-[10px] font-semibold text-white">
                <Sparkles className="h-2.5 w-2.5" /> Consigliato
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              Ideale per sedi con uno o più server: scrivi il nome della sede e ottieni{' '}
              <span className="font-medium text-fg">un solo comando</span> da incollare su tutti i Proxmox VE
              e PBS. Si registrano automaticamente.
            </p>
            <span className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-accent-text group-hover:translate-x-0.5 transition-transform">
              Crea sede e genera comando <ArrowRight className="h-3.5 w-3.5" />
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStep('server')}
          className="group flex w-full items-start gap-4 rounded-2xl border border-line bg-surface-2/60 p-5 text-left transition hover:border-line-strong hover:bg-surface-2"
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#f97316] to-[#ea580c] text-white shadow-[0_8px_20px_-6px_rgb(249_115_22/0.45)]">
            <Server className="h-6 w-6" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-base font-semibold text-fg">Singolo server Proxmox</div>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              Aggiungi manualmente un singolo Proxmox VE o Backup Server scegliendo nome e sede (via agent
              oppure connessione diretta API in LAN).
            </p>
            <span className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-muted group-hover:text-fg">
              Configura un server <ArrowRight className="h-3.5 w-3.5" />
            </span>
          </div>
        </button>
      </div>
    </Drawer>
  );
}
