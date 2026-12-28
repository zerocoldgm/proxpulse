import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, CheckCircle2, LifeBuoy, Sparkles, X } from 'lucide-react';
import { CodeLine } from './CodeLine.jsx';

/**
 * Costruisce una checklist guidata passo-passo (Pronto Soccorso 1-2-3) su misura
 * per qualsiasi problema reale di Proxmox VE / PBS, precompilando nomi di pool, dischi e seriali.
 */
function buildRunbook(issue) {
  const msg = String(issue.message || '');
  const node = issue.node || 'il nodo interessato';
  const target = issue.target || '';
  const serial = msg.match(/S\/N\s+([A-Za-z0-9_-]+)/)?.[1] || '';
  const dev = msg.match(/(\/dev\/[a-z0-9]+)/i)?.[1] || (String(target).startsWith('/dev/') ? target : '');
  const pool = msg.match(/Pool(?: ZFS)?\s+([A-Za-z0-9._-]+)/i)?.[1] || '';

  if (issue.category === 'cert') {
    return {
      title: 'Rinnovo guidato Certificato TLS',
      safety: 'Nessuna VM o container verrà spento o riavviato.',
      link: { to: '/certs', label: 'Apri pagina Certificati TLS →' },
      steps: [
        {
          title: 'Apri la pagina Certificati TLS di ProxPulse',
          desc: 'Troverai già pronta la procedura 1-2-3 esatta per questo certificato (ACME, Self-signed o PBS con Fingerprint).',
        },
        {
          title: `Esegui il comando nella Shell di ${node}`,
          desc: 'Copia il comando dalla scheda certificato e incollalo nella Shell web di Proxmox.',
        },
      ],
    };
  }

  if (issue.category === 'raid' || (issue.category === 'disk' && /FAILED|GUASTO/i.test(msg))) {
    const pName = pool || '<nome_pool>';
    return {
      title: 'Pronto Soccorso: Disco guasto / Pool ZFS degradato',
      safety:
        'Finché il pool è DEGRADED i tuoi dati sono ancora accessibili: NON riavviare il server prima di avere un backup fresco.',
      warning: serial
        ? `Prima di estrarre fisicamente il disco controlla sull'etichetta che il seriale corrisponda ESATTAMENTE a: ${serial}`
        : 'Prima di estrarre il disco verifica due volte modello e numero di serie per non sfilare il disco sano!',
      steps: [
        {
          title: `Verifica lo stato esatto del pool nella Shell di ${node}`,
          desc: 'Apri Proxmox → clicca sul nodo → Shell in alto a destra e controlla quale disco è marcato FAULTED o UNAVAIL.',
          code: pool ? `zpool status -v ${pool}` : 'zpool status -v',
        },
        {
          title: 'Assicurati di avere un backup aggiornato prima di mettere mano ai dischi',
          desc: 'Con il RAID degradato non hai più rete di sicurezza: controlla nella scheda Backup che le VM importanti siano state salvate di recente.',
        },
        {
          title: 'Identifica il disco fisico da sostituire',
          desc: serial
            ? `Cerca il disco con seriale ${serial}${dev ? ` (${dev})` : ''} e spegni/estrai solo quello guasto.`
            : 'Usa il comando qui sotto per leggere modello e seriale esatto di tutti i dischi del nodo.',
          code: 'lsblk -o NAME,SIZE,MODEL,SERIAL',
        },
        {
          title: 'Dopo aver inserito il disco nuovo, avvia la ricostruzione (resilver)',
          desc: 'Sostituisci <VECCHIO_DISCO> e <NUOVO_DISCO_BY_ID> con i nomi mostrati da zpool status e ls -l /dev/disk/by-id/.',
          code: `zpool replace ${pName} <VECCHIO_DISCO> /dev/disk/by-id/<NUOVO_DISCO>`,
        },
      ],
    };
  }

  if (issue.category === 'hwraid') {
    return {
      title: 'Pronto Soccorso: Controller RAID Hardware / mdadm',
      safety:
        'Non forzare mai un disco in stato "Online" dal controller senza aver verificato se ha settori danneggiati.',
      warning: serial
        ? `Verifica sull'etichetta del cassetto fisico il seriale ${serial} prima di estrarre il disco.`
        : 'Se il server ha un LED fisico rosso sul cassetto disco, usa quello come conferma visiva prima di sfilarlo.',
      steps: [
        {
          title: `Controlla lo stato completo del controller su ${node}`,
          desc: 'Apri la Shell di Proxmox e verifica quale slot e quale array sono segnalati.',
          code: 'cat /proc/mdstat; command -v storcli64 && storcli64 /call/eall/sall show',
        },
        {
          title: 'Verifica di avere un backup recente delle VM',
          desc: 'Se la batteria BBU è scarica o un disco è guasto, un backup aggiornato ti mette al sicuro al 100%.',
        },
        {
          title: 'Sostituisci il disco nello slot indicato e controlla la ricostruzione',
          desc: 'Una volta inserito il disco sostitutivo (di pari o maggiore capacità), il controller avvia il rebuild automaticamente: ProxPulse ti avviserà appena torna tutto verde.',
        },
      ],
    };
  }

  if (issue.category === 'disk') {
    return {
      title: 'Pronto Soccorso: Avviso SMART / Usura / Temperatura disco',
      safety:
        'Il disco sta ancora funzionando, ma ti sta avvisando in anticipo: hai tempo di pianificare il cambio senza fermi improvvisi.',
      steps: [
        {
          title: `Leggi il report SMART dettagliato su ${node}`,
          desc: 'Controlla temperatura, settori riallocati e vita residua dell’SSD.',
          code: dev ? `smartctl -a ${dev}` : 'lsblk -o NAME,MODEL,SERIAL,SIZE',
        },
        {
          title: 'Se la temperatura è alta (>55°C), controlla ventole e filtri antipolvere',
          desc: 'Spesso basta pulire la griglia frontale del server o verificare che la stanza server sia climatizzata.',
        },
        {
          title: 'Se l’SSD è usurato o ha errori pre-guasto, ordina subito un ricambio',
          desc: serial
            ? `Annota il seriale ${serial} e la capacità dalla scheda Bay dischi per ordinare un ricambio identico o superiore.`
            : 'Usa la scheda Bay dischi per scaricare la scheda di sostituzione per il tecnico.',
        },
      ],
    };
  }

  if (String(issue.id || '').startsWith('lvm-meta|') || /Metadata LVM-Thin/i.test(msg)) {
    const lvPath = target || 'pve/data';
    return {
      title: 'Pronto Soccorso: Metadata LVM-Thin quasi pieni',
      safety:
        'Espandere i metadata LVM-Thin si fa a caldo senza spegnere nessuna VM, ma va fatto PRIMA che raggiunga il 100%!',
      warning:
        'Se i metadata di un thin-pool arrivano al 100%, tutte le VM su quello storage si congelano immediatamente.',
      steps: [
        {
          title: `Controlla subito Data% e Meta% del pool nella Shell di ${node}`,
          desc: 'Verifica quanto spazio libero resta nel Volume Group (VFree) e l’occupazione esatta dei metadata.',
          code: 'lvs -a -o vg_name,lv_name,lv_size,data_percent,metadata_percent && vgs',
        },
        {
          title: `Espandi i metadata del pool ${lvPath} a caldo`,
          desc: 'Aggiungi 1 GB ai metadata (se il VG ha spazio libero): è immediato e non interrompe le VM.',
          code: `lvextend --poolmetadatasize +1G ${lvPath}`,
        },
        {
          title: 'Rimuovi vecchi snapshot dimenticati se il pool continua a crescere',
          desc: 'Tanti snapshot vecchi consumano molti metadata: ripulisci gli snapshot obsoleti dalla scheda Snapshots delle VM.',
        },
      ],
    };
  }

  if (String(issue.id || '').startsWith('oom|') || /OOM-Killer/i.test(msg)) {
    return {
      title: 'Pronto Soccorso: OOM-Killer Linux attivato (RAM esaurita)',
      safety:
        'Il kernel ha terminato un processo (spesso una VM QEMU) per evitare il blocco completo del nodo Proxmox.',
      steps: [
        {
          title: `Scopri subito quale VM o processo è stato terminato su ${node}`,
          desc: 'Esegui questo comando in sola lettura nella Shell di Proxmox.',
          code: "dmesg -T | grep -i -E 'out of memory|killed process' | tail -n 20",
        },
        {
          title: 'Controlla l’utilizzo reale della RAM e dello ZFS ARC',
          desc: 'Su nodi ZFS, se ARC non ha un tetto massimo (zfs_arc_max), può lasciare poca RAM alle VM.',
          code: 'free -h && awk \'/^size / {printf "ZFS ARC: %.1f GB\\n", $3/1024/1024/1024}\' /proc/spl/kstat/zfs/arcstats 2>/dev/null || true',
        },
        {
          title: 'Riduci l’overcommit RAM o imposta un limite ZFS ARC',
          desc: 'Verifica che la somma della RAM assegnata alle VM accese lasci almeno il 15% libero all’host Proxmox.',
        },
      ],
    };
  }

  if (String(issue.id || '').startsWith('svc|') || /Servizio critico Proxmox/i.test(msg)) {
    const svc = target || 'pveproxy';
    return {
      title: `Pronto Soccorso: Servizio critico "${svc}" fermo`,
      safety: 'Riavviare pveproxy / pvedaemon / pvestatd non spegne né interrompe le VM già in esecuzione.',
      steps: [
        {
          title: `Leggi il motivo esatto del crash di ${svc} su ${node}`,
          desc: 'Controlla stato e ultime 40 righe di log prima di riavviarlo.',
          code: `systemctl status ${svc} --no-pager && journalctl -u ${svc} -n 40 --no-pager`,
        },
        {
          title: `Riavvia il servizio ${svc}`,
          desc: 'Se il problema era transitorio, il servizio tornerà attivo subito e ProxPulse diventerà verde entro 1 minuto.',
          code: `systemctl restart ${svc}`,
        },
      ],
    };
  }

  if (issue.category === 'storage') {
    return {
      title: 'Pronto Soccorso: Storage quasi pieno o non attivo',
      safety:
        'Non lasciare mai uno storage ZFS o LVM-thin arrivare al 100%: le VM si bloccherebbero in pausa I/O.',
      steps: [
        {
          title: `Controlla subito cosa occupa più spazio su ${node}`,
          desc: 'Apri la Shell di Proxmox e verifica i volumi/file più grandi (spesso sono ISO vecchie o vecchi backup/snapshot).',
          code: 'df -h; pvesm status',
        },
        {
          title: 'Elimina vecchie ISO, snapshot dimenticati o backup obsoleti',
          desc: 'In Proxmox vai sullo storage indicato → Backups / ISO Images e rimuovi ciò che non serve più (oppure imposta una retention automatica).',
        },
        {
          title: 'Se è un Datastore PBS, lancia Prune & Garbage Collection',
          desc: 'Su Proxmox Backup Server lo spazio dei vecchi backup viene liberato effettivamente solo dopo il Garbage Collect.',
          code: 'proxmox-backup-manager garbage-collection start <datastore>',
        },
      ],
    };
  }

  if (issue.category === 'node' || issue.category === 'cluster' || issue.category === 'server') {
    return {
      title: 'Pronto Soccorso: Server / Nodo offline o Quorum perso',
      safety:
        'Non forzare "pvecm expected 1" a cuor leggero se il nodo offline potrebbe riaccendersi da solo: rischieresti uno split-brain.',
      steps: [
        {
          title: 'Controlla alimentazione, UPS e connessione internet della sede',
          desc: 'Verifica se è saltata la corrente, il router della sede o il cavo di rete del server (o accedi via iDRAC / iLO / IPMI se presente).',
        },
        {
          title: 'Se sei in un cluster Proxmox, verifica lo stato del quorum da un nodo acceso',
          desc: 'Apri la Shell di uno dei nodi ancora online ed esegui questo comando.',
          code: 'pvecm status',
        },
        {
          title: "Se il server è acceso ma non invia dati a ProxPulse, lancia l'auto-diagnosi dell'agent",
          desc: 'In pochi secondi ti dice se è un problema di rete, DNS o timer systemd.',
          code: 'proxpulse-agent doctor && proxpulse-agent test',
        },
      ],
    };
  }

  if (issue.category === 'network') {
    const isNtp = /NTP|orologio/i.test(msg);
    if (isNtp) {
      return {
        title: 'Pronto Soccorso: Orologio NTP non sincronizzato',
        safety:
          'Riallineare l’orologio non riavvia nessuna VM ma evita errori su 2FA, certificati TLS e cluster.',
        steps: [
          {
            title: `Controlla lo stato NTP nella Shell di ${node}`,
            desc: 'Verifica se chrony o systemd-timesyncd riesce a raggiungere i server NTP esterni.',
            code: 'timedatectl status; command -v chronyc && chronyc tracking',
          },
          {
            title: 'Forza la sincronizzazione o controlla che la porta UDP 123 sia aperta sul firewall',
            desc: 'Se il nodo è su una rete isolata, punta chrony al server NTP aziendale (o al router della sede).',
            code: 'systemctl restart chrony 2>/dev/null || systemctl restart systemd-timesyncd',
          },
        ],
      };
    }
    return {
      title: 'Pronto Soccorso: Rete fisica degradata o Bond/LACP con cavo scollegato',
      safety:
        'Con un bond ridondato il traffico continua sul cavo attivo, ma conviene ripristinare subito il secondo link.',
      steps: [
        {
          title: `Verifica lo stato di schede fisiche e Bond nella Shell di ${node}`,
          desc: 'Controlla quale interfaccia è DOWN oppure negoziata a 100 Mbps invece di 1/10 Gbps.',
          code: 'ip -br link; ls /proc/net/bonding/ >/dev/null 2>&1 && cat /proc/net/bonding/*',
        },
        {
          title: 'Controlla cavo patch, modulo SFP+ e porta sullo switch',
          desc: 'Una discesa a 100 Mbps è quasi sempre un cavo RJ45 difettoso o un connettore leggermente sfilato.',
        },
      ],
    };
  }

  if (issue.category === 'ups') {
    return {
      title: 'Pronto Soccorso: Allarme UPS / Alimentazione',
      safety:
        'La sede potrebbe essere senza corrente elettrica: verifica subito l’autonomia residua prima che le batterie si scarichino.',
      steps: [
        {
          title: `Leggi lo stato aggiornato dell'UPS su ${node}`,
          desc: 'Verifica carica batteria, carico in percentuale e minuti residui.',
          code: 'command -v upsc && upsc $(upsc -l | head -n1) || apcaccess status',
        },
        {
          title: 'Se la corrente non torna entro pochi minuti, spegni in modo ordinato le VM non essenziali',
          desc: 'Uno spegnimento pulito da Proxmox evita qualsiasi corruzione di database o filesystem.',
        },
      ],
    };
  }

  if (issue.category === 'backup' || issue.category === 'task') {
    return {
      title: 'Pronto Soccorso: Backup VM/CT mancante o fallito',
      safety: 'Verificare subito il motivo del fallimento ti protegge da ransomware e rotture improvvise.',
      steps: [
        {
          title: 'Apri la sezione Backup in Proxmox',
          desc: 'Vai su Datacenter → Backup e verifica che la VM/CT segnalata sia inclusa in un job schedulato (oppure premi "Run now" per testare).',
        },
        {
          title: 'Se il job è fallito, controlla il log dell’ultimo task',
          desc: 'Nel pannello inferiore di Proxmox (Tasks) fai doppio clic sulla riga rossa: i motivi più comuni sono storage pieno, lock rimasto appeso o fingerprint PBS cambiato.',
        },
      ],
    };
  }

  return {
    title: 'Procedura guidata di verifica',
    safety: 'Tutti i comandi qui sotto sono in sola lettura e sicuri da eseguire sul nodo.',
    steps: [
      {
        title: `Esegui la diagnosi rapida sul nodo ${node}`,
        desc: 'Controlla lo stato dell’agent e il collegamento verso ProxPulse.',
        code: 'proxpulse-agent doctor && proxpulse-agent test',
      },
      {
        title: 'Verifica i dettagli del server in ProxPulse',
        desc: 'Una volta risolto il problema sul server, il semaforo torna verde automaticamente entro 60 secondi.',
      },
    ],
  };
}

/**
 * Modale interattivo "Pronto Soccorso Server" (Runbook 1-2-3 spuntabile per ogni guasto reale).
 *
 * @param {{ issue: any | null, onClose: () => void }} props
 */
export function IssueRunbookModal({ issue, onClose }) {
  const [done, setDone] = useState(/** @type {Record<number, boolean>} */ ({}));

  useEffect(() => {
    if (!issue) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [issue, onClose]);

  if (!issue) return null;

  const book = buildRunbook(issue);
  const doneCount = book.steps.filter((_, i) => done[i]).length;
  const pctDone = book.steps.length ? Math.round((doneCount / book.steps.length) * 100) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={book.title}
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line bg-surface-2 px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-accent/40 bg-accent/15 text-accent-text">
              <LifeBuoy className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-bold text-fg">{book.title}</h2>
              <p className="mt-0.5 text-xs text-muted">{issue.message}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Chiudi guida" className="btn-ghost px-2 py-1.5">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Barra progresso checklist */}
        <div className="border-b border-line bg-surface px-5 py-2.5">
          <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
            <span>Spunta ogni passo man mano che lo completi</span>
            <span className="font-mono font-semibold text-fg">
              {doneCount}/{book.steps.length} completati
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#2563eb] to-[#22c55e] transition-all duration-300"
              style={{ width: `${pctDone}%` }}
            />
          </div>
        </div>

        <div className="flex-1 space-y-3.5 overflow-y-auto p-5 text-xs">
          {book.safety && (
            <div className="flex items-start gap-2.5 rounded-xl border border-ok/30 bg-ok/[0.06] px-3.5 py-2.5 text-fg">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
              <span>{book.safety}</span>
            </div>
          )}

          {book.warning && (
            <div className="flex items-start gap-2.5 rounded-xl border border-warn/45 bg-warn/[0.08] px-3.5 py-2.5 text-fg">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
              <span>{book.warning}</span>
            </div>
          )}

          <ol className="space-y-3">
            {book.steps.map((step, i) => {
              const checked = Boolean(done[i]);
              return (
                <li
                  key={i}
                  className={`rounded-xl border p-3.5 transition ${
                    checked ? 'border-ok/40 bg-ok/[0.04]' : 'border-line bg-surface-2/50'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => setDone((prev) => ({ ...prev, [i]: !prev[i] }))}
                      aria-pressed={checked}
                      aria-label={`Segna passo ${i + 1} come completato`}
                      className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border text-xs font-bold transition ${
                        checked ? 'border-ok bg-ok text-bg' : 'border-accent-2 bg-accent-2 text-white'
                      }`}
                    >
                      {checked ? <Check className="h-3.5 w-3.5" /> : i + 1}
                    </button>
                    <div className="min-w-0 flex-1 space-y-2">
                      <div>
                        <div className={`font-semibold ${checked ? 'line-through text-muted' : 'text-fg'}`}>
                          {step.title}
                        </div>
                        <p className="mt-0.5 leading-relaxed text-muted">{step.desc}</p>
                      </div>
                      {step.code && <CodeLine code={step.code} />}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <span className="inline-flex items-center gap-1.5 text-muted">
              <Sparkles className="h-3.5 w-3.5 text-accent-text" />
              Appena risolvi sul server, ProxPulse aggiorna lo stato in automatico.
            </span>
            <div className="flex items-center gap-2">
              {book.link && (
                <Link to={book.link.to} onClick={onClose} className="btn-primary py-1.5 text-xs">
                  {book.link.label}
                </Link>
              )}
              <button type="button" onClick={onClose} className="btn-ghost py-1.5 text-xs">
                Chiudi
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
