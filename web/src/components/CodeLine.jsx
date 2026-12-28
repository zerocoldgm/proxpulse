import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { notifyToast } from '../toast.jsx';

async function copyText(/** @type {string} */ text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      return await navigator.clipboard.writeText(text);
    } catch {
      /* permesso negato: usa il metodo alternativo */
    }
  }
  // http in LAN: l'API clipboard non è disponibile, usiamo il vecchio metodo
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
}

/**
 * Testo da copiare così com'è (un comando, un indirizzo), con il pulsante "Copia".
 * @param {{ code: string }} props
 */
export function CodeLine({ code }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await copyText(code);
    setCopied(true);
    notifyToast('Comando copiato negli appunti');
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <div className="group relative rounded-xl border border-line bg-bg/80">
      <pre
        tabIndex={0}
        className="overflow-x-auto whitespace-pre-wrap break-words px-4 py-3 pr-24 font-mono text-[12px] leading-relaxed text-fg/90"
      >
        {code.split(/ (?=--)/).map((part, i) =>
          i === 0 ? (
            part
          ) : (
            <span key={i}>
              {' '}
              <span className="whitespace-nowrap">{part}</span>
            </span>
          ),
        )}
      </pre>
      <button type="button" onClick={copy} className="btn-ghost absolute right-2 top-2 px-2.5 py-1.5 text-xs">
        {copied ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? 'Copiato' : 'Copia'}
      </button>
    </div>
  );
}
