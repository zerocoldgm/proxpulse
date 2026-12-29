import { useEffect, useRef, useState } from 'react';
import { Download, FileSignature, KeyRound, ShieldCheck, Sparkles, Upload } from 'lucide-react';
import { api } from '../../api.js';
import { dateTime } from '../../format.js';
import { notifyToast } from '../../toast.jsx';
import { Card, CardHeader, Field, Segmented, StatusBadge } from '../../components/ui.jsx';
import { ActionResult, useAction } from '../../components/feedback.jsx';
import { CodeLine } from '../../components/CodeLine.jsx';
import { PasswordField } from '../../components/PasswordField.jsx';
import {
  generateBrowserSigningKey,
  isBrowserEd25519Supported,
  parseBrowserKeyFile,
  sha256Hex,
  signSshSig,
} from '../../lib/sshsig-browser.js';

/** @typedef {import('../../../../shared/types.js').AgentSigning} AgentSigning */

/**
 * Lo script da firmare si prende dal repository, non da questo pannello: si firma ciò che è
 * pubblicato, non ciò che si trova sulla VPS.
 */
const SOURCE =
  'https://raw.githubusercontent.com/zerocoldgm/proxpulse/main/server/agent/scripts/proxpulse-agent.sh';
// percorsi tra virgolette e con $HOME: valgono sia in PowerShell sia nei terminali di Mac e Linux
const KEY_FILE = '$HOME/proxpulse-firma';
const SCRIPT_FILE = '$HOME/proxpulse-agent.sh';
/** In PowerShell `curl` è un'altra cosa: il programma vero si chiama curl.exe. */
const DOWNLOAD = {
  windows: `curl.exe -fsSLo "${SCRIPT_FILE}" ${SOURCE}`,
  unix: `curl -fsSLo "${SCRIPT_FILE}" ${SOURCE}`,
};
/** Comando unico rapido: scarica, firma e stampa/copia la firma in un solo passaggio. */
const QUICK_SIGN = {
  windows: `$s="${SCRIPT_FILE}"; curl.exe -fsSLo $s ${SOURCE}; ssh-keygen -Y sign -n proxpulse-agent -f "${KEY_FILE}" $s; Get-Content -Raw "$s.sig" | Set-Clipboard`,
  unix: `s="${SCRIPT_FILE}" && curl -fsSLo "$s" ${SOURCE} && ssh-keygen -Y sign -n proxpulse-agent -f "${KEY_FILE}" "$s" && cat "$s.sig"`,
};
/** @type {[string, string][]} */
const SYSTEMS = [
  ['windows', 'Windows'],
  ['unix', 'Mac / Linux'],
];

function downloadTextFile(filename, content) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function fetchAgentScriptBytes() {
  const res = await fetch('/agent/proxpulse-agent.sh', { cache: 'no-store', credentials: 'same-origin' });
  if (!res.ok) throw new Error('Impossibile leggere lo script agent dal server.');
  return new Uint8Array(await res.arrayBuffer());
}

function Step({ n, children }) {
  return (
    <li className="flex gap-3">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-line text-[11px] font-semibold text-muted">
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">{children}</div>
    </li>
  );
}

/** Generazione e firma 1-click interamente nel browser: la chiave privata non tocca mai la VPS. */
function BrowserQuickKeygen({ version, onSaved }) {
  const [password, setPassword] = useState('');
  const [busy, result, run] = useAction();

  const generateAndArm = (e) => {
    e.preventDefault();
    run(async () => {
      const gen = await generateBrowserSigningKey();
      // 1) Carica SOLO la chiave pubblica sulla VPS (conferma password richiesta)
      await api.put('/agents/signing-key', { key: gen.publicKeyLine, password });
      // 2) Scarica la chiave privata .ppkey SOLO sul PC dell'amministratore
      downloadTextFile('proxpulse-chiave-firma.ppkey', gen.keyFileText);
      // 3) Firma subito lo script dell'agent attuale localmente in RAM e invia SOLO la firma
      const bytes = await fetchAgentScriptBytes();
      const signature = await signSshSig(bytes, {
        privateKey: gen.privateKey,
        blobBytes: gen.blobBytes,
      });
      await api.put('/agents/signature', { signature });
      setPassword('');
      onSaved();
      notifyToast(`Chiave armata e agent v${version} firmato! Conserva il file .ppkey scaricato.`);
      return `Chiave Ed25519 armata (${gen.fingerprint}) e agent v${version} già firmato. Conserva il file "proxpulse-chiave-firma.ppkey" sul tuo PC o nel gestore password!`;
    });
  };

  return (
    <form
      onSubmit={generateAndArm}
      className="space-y-3 rounded-2xl border border-accent/35 bg-gradient-to-br from-accent/12 via-accent/[0.04] to-surface p-4"
    >
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent-2 text-white shadow-[0_6px_16px_-6px_rgb(37_99_235/0.75)]">
          <Sparkles className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-fg">Metodo rapido 1 clic (dal browser, zero terminale)</h3>
          <p className="mt-0.5 text-xs text-muted">
            Il tuo browser genera la chiave Ed25519 in locale, scarica il file segreto{' '}
            <code className="font-mono text-fg">.ppkey</code> sul tuo PC (non tocca mai la VPS) e firma subito
            l'agent v{version}.
          </p>
        </div>
      </div>

      <Field label="Conferma password amministratore">
        <input
          type="password"
          className="input"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="La tua password di accesso a ProxPulse"
          autoComplete="current-password"
          required
        />
      </Field>
      <ActionResult result={result} />
      <button type="submit" className="btn-primary w-full justify-center text-xs" disabled={busy}>
        <Download className="h-3.5 w-3.5" />
        {busy ? 'Generazione e firma locale…' : `Genera chiave, scarica .ppkey e firma agent v${version}`}
      </button>
    </form>
  );
}

/** Firma in 1 clic con file `.ppkey` già scaricato: la chiave privata viene letta solo in RAM del browser. */
function BrowserQuickSign({ version, expectedFingerprint, onSaved }) {
  const inputRef = useRef(/** @type {HTMLInputElement | null} */ (null));
  const [busy, result, run] = useAction();

  const handleFile = (file) => {
    if (!file) return;
    run(async () => {
      const text = await file.text();
      const parsed = await parseBrowserKeyFile(text);
      if (expectedFingerprint && parsed.fingerprint !== expectedFingerprint) {
        throw new Error(
          `Questo file .ppkey ha impronta ${parsed.fingerprint}, diversa da quella attiva su ProxPulse (${expectedFingerprint}).`,
        );
      }
      const bytes = await fetchAgentScriptBytes();
      const hash = await sha256Hex(bytes);
      const signature = await signSshSig(bytes, {
        privateKey: parsed.privateKey,
        blobBytes: parsed.blobBytes,
      });
      await api.put('/agents/signature', { signature });
      onSaved();
      notifyToast(`Agent v${version} firmato dal browser!`);
      return `Agent v${version} firmato in locale (SHA-256 script: ${hash.slice(0, 12)}…) e pronto per tutti i nodi.`;
    });
  };

  return (
    <div className="space-y-3 rounded-2xl border border-accent/35 bg-gradient-to-br from-accent/12 via-accent/[0.04] to-surface p-4">
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent-2 text-white">
          <KeyRound className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-bold text-fg">Firma v{version} in 1 clic dal browser</h3>
          <p className="mt-0.5 text-xs text-muted">
            Seleziona il tuo file <code className="font-mono text-fg">proxpulse-chiave-firma.ppkey</code>: la
            firma viene calcolata nel browser e sul server arriva solo la firma.
          </p>
        </div>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".ppkey,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          handleFile(f);
        }}
      />
      <ActionResult result={result} />
      <button
        type="button"
        className="btn-primary w-full justify-center text-xs"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
      >
        <Upload className="h-3.5 w-3.5" />
        {busy ? 'Firma locale in corso…' : `Seleziona file .ppkey e firma agent v${version}`}
      </button>
    </div>
  );
}

/** Imposta, cambia o toglie la chiave pubblica: serve di nuovo la password. */
function KeyForm({ current, onSaved }) {
  const [key, setKey] = useState('');
  const [password, setPassword] = useState('');
  const [busy, result, run] = useAction();
  const save = (value, done) =>
    run(async () => {
      await api.put('/agents/signing-key', { key: value, password });
      setKey('');
      setPassword('');
      onSaved();
      return done;
    });

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save(
          key,
          'Chiave salvata: ora il comando di installazione può attivare l’aggiornamento dal pannello.',
        );
      }}
    >
      <Field label="Chiave pubblica di firma" hint="La riga che inizia con ssh-ed25519">
        <input
          className="input font-mono text-xs"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="ssh-ed25519 AAAA… proxpulse-firma"
          spellCheck={false}
          autoComplete="off"
          required
        />
      </Field>
      <PasswordField
        value={password}
        onChange={setPassword}
        hint="Richiesta di nuovo: questa chiave decide quali aggiornamenti accetteranno i nodi"
      />
      <ActionResult result={result} />
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={busy}>
          {current ? 'Sostituisci la chiave' : 'Salva la chiave'}
        </button>
        {current && (
          <button
            type="button"
            className="btn-ghost"
            disabled={busy || !password}
            onClick={() => save('', 'Chiave rimossa: gli agent si aggiornano solo dai nodi.')}
          >
            Rimuovi la chiave
          </button>
        )}
      </div>
    </form>
  );
}

/** Carica la firma dell'agent di questa versione, con i comandi per farla sul proprio computer. */
function SignatureForm({ version, expectedFingerprint, browserCrypto, onSaved }) {
  const [system, setSystem] = useState('windows');
  const [signature, setSignature] = useState('');
  const [busy, result, run] = useAction();
  const upload = (/** @type {import('react').FormEvent} */ e) => {
    e.preventDefault();
    run(async () => {
      await api.put('/agents/signature', { signature });
      setSignature('');
      onSaved();
      return `Firma valida: l'agent versione ${version} si può installare dal pannello.`;
    });
  };

  return (
    <div className="space-y-4">
      {browserCrypto && (
        <BrowserQuickSign version={version} expectedFingerprint={expectedFingerprint} onSaved={onSaved} />
      )}
      <form onSubmit={upload} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">Oppure da terminale sul tuo computer, dove tieni la chiave:</p>
          <Segmented value={system} onChange={setSystem} options={SYSTEMS} label="Sistema del tuo computer" />
        </div>
        <div className="rounded-xl border border-line bg-surface-2/50 p-3.5">
          <p className="mb-2 text-xs font-medium text-fg">
            Comando rapido da terminale
            {system === 'windows' ? ' (copia la firma negli appunti)' : ''}:
          </p>
          <CodeLine code={QUICK_SIGN[system]} />
        </div>
        <ol className="space-y-4">
          <Step n="1">
            <p className="text-sm text-muted">
              Scarica l'agent dal repository (apposta non da questo pannello: firmi ciò che è pubblicato, non
              ciò che si trova sulla VPS).
            </p>
            <CodeLine code={DOWNLOAD[system]} />
          </Step>
          <Step n="2">
            <p className="text-sm text-muted">Firmalo: ti chiede la passphrase della chiave.</p>
            <CodeLine code={`ssh-keygen -Y sign -n proxpulse-agent -f "${KEY_FILE}" "${SCRIPT_FILE}"`} />
          </Step>
          <Step n="3">
            <p className="text-sm text-muted">Mostra la firma e incollala qui sotto.</p>
            <CodeLine code={`cat "${SCRIPT_FILE}.sig"`} />
            <Field label="Firma" hint="Tutto il testo, dalla riga BEGIN SSH SIGNATURE alla riga END">
              <textarea
                className="input h-28 font-mono text-xs"
                value={signature}
                onChange={(e) => setSignature(e.target.value)}
                spellCheck={false}
                required
              />
            </Field>
          </Step>
        </ol>
        <ActionResult result={result} />
        <button className="btn-primary" disabled={busy}>
          Carica la firma
        </button>
      </form>
    </div>
  );
}

/**
 * Aggiornamento degli agent dal pannello: chiave pubblica con cui i nodi controllano le nuove
 * versioni e firma della versione attuale. La chiave privata non passa mai da qui.
 * @param {{ signing: AgentSigning, onChange: () => void }} props
 */
export function SigningCard({ signing, onChange }) {
  const [editKey, setEditKey] = useState(false);
  const [browserCrypto, setBrowserCrypto] = useState(false);

  useEffect(() => {
    let alive = true;
    isBrowserEd25519Supported().then((ok) => {
      if (alive) setBrowserCrypto(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  const status = !signing.key
    ? ['disabled', 'Non attivo']
    : signing.signed
      ? ['ok', `Versione ${signing.version} firmata`]
      : ['warning', `Versione ${signing.version} da firmare`];

  return (
    <Card>
      <CardHeader
        icon={FileSignature}
        title="Aggiornamento dal pannello"
        subtitle="Solo versioni firmate con la tua chiave"
        right={<StatusBadge status={status[0]} label={status[1]} />}
      />
      <div className="space-y-5 p-5">
        <p className="text-sm text-muted">
          I nodi installano una nuova versione dell'agent solo se è <span className="text-fg">firmata</span>{' '}
          con la tua chiave. La parte segreta della chiave resta sul tuo computer: chi entrasse in ProxPulse
          non potrebbe far eseguire nulla sui tuoi server.
        </p>

        {!signing.key ? (
          <>
            {browserCrypto && <BrowserQuickKeygen version={signing.version} onSaved={onChange} />}
            <div className="space-y-4 pt-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-faint">
                Oppure con ssh-keygen da terminale
              </p>
              <ol className="space-y-4">
                <Step n="1">
                  <p className="text-sm text-muted">
                    Sul tuo computer (PowerShell su Windows, Terminale su Mac e Linux) crea la chiave, una
                    volta sola. Ti chiede una passphrase: sceglila robusta.
                  </p>
                  <CodeLine code={`ssh-keygen -t ed25519 -C proxpulse-firma -f "${KEY_FILE}"`} />
                </Step>
                <Step n="2">
                  <p className="text-sm text-muted">Mostra la parte pubblica e incollala qui sotto.</p>
                  <CodeLine code={`cat "${KEY_FILE}.pub"`} />
                </Step>
              </ol>
              <KeyForm current={false} onSaved={onChange} />
            </div>
            <p className="text-xs text-faint">
              Tieni una copia del file chiave in un posto sicuro, non sulla VPS: se lo perdi dovrai creare una
              chiave nuova e rieseguire il comando di installazione sui nodi.
            </p>
          </>
        ) : (
          <>
            <div className="rounded-xl border border-line bg-bg/40 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-muted">
                  <ShieldCheck className="h-3.5 w-3.5 text-ok" /> Chiave di firma attiva
                </span>
                <button
                  type="button"
                  className="btn-ghost px-2.5 py-1 text-xs"
                  onClick={() => setEditKey(!editKey)}
                >
                  {editKey ? 'Annulla' : 'Cambia o rimuovi'}
                </button>
              </div>
              <div className="mt-1 break-all font-mono text-xs text-fg/90">{signing.fingerprint}</div>
              <p className="mt-2 text-xs text-faint">
                È l'impronta della tua chiave (la stessa di <span className="font-mono">ssh-keygen -lf</span>
                ). Sui nodi si attiva con il comando di installazione, pulsante{' '}
                <span className="text-muted">Comando</span>.
              </p>
            </div>
            {editKey && (
              <>
                <p className="text-xs text-warn">
                  I nodi già installati continuano ad accettare solo la chiave di prima, finché non riesegui
                  lì il comando di installazione.
                </p>
                <KeyForm
                  current
                  onSaved={() => {
                    setEditKey(false);
                    onChange();
                  }}
                />
              </>
            )}
            {signing.signed ? (
              <p className="text-sm text-muted">
                Firma caricata{signing.signedAt ? ` il ${dateTime(signing.signedAt)}` : ''}. I nodi rimasti a
                una versione precedente, con l'aggiornamento dal pannello attivo, si aggiornano con il
                pulsante <span className="text-fg">Aggiorna</span> accanto al server.
              </p>
            ) : (
              !editKey && (
                <SignatureForm
                  version={signing.version}
                  expectedFingerprint={signing.fingerprint}
                  browserCrypto={browserCrypto}
                  onSaved={onChange}
                />
              )
            )}
          </>
        )}
      </div>
    </Card>
  );
}
