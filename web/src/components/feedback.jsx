import { useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { errorText } from '../api.js';

/**
 * Esito di un'azione: in corso (`loading`) oppure finita, bene o male (`ok`), con il testo da mostrare.
 * @typedef {{ ok?: boolean, text?: import('react').ReactNode, loading?: boolean }} Outcome
 */

/**
 * Esito di un'azione ({ ok, text } oppure { loading: true }): riquadro colorato sotto un form,
 * oppure `inline` accanto a un pulsante.
 * @param {{ result: Outcome | null, inline?: boolean, pending?: string }} props
 */
export function ActionResult({ result, inline = false, pending = 'Invio in corso…' }) {
  if (!result) return null;
  if (result.loading)
    return (
      <span role="status" className="flex items-center gap-2 text-sm text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> {pending}
      </span>
    );
  const Icon = result.ok ? CheckCircle2 : XCircle;
  if (inline)
    return (
      <span
        role={result.ok ? 'status' : 'alert'}
        className={`flex items-start gap-2 text-sm ${result.ok ? 'text-ok' : 'text-crit'}`}
      >
        <Icon className="mt-0.5 h-4 w-4 shrink-0" /> {result.text}
      </span>
    );
  return (
    <p
      role={result.ok ? 'status' : 'alert'}
      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${result.ok ? 'border-ok/30 bg-ok/10 text-ok' : 'border-crit/30 bg-crit/10 text-crit'}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" /> {result.text}
    </p>
  );
}

/**
 * Esegue un'azione di un form mostrando l'esito: `run(fn)` chiama fn, il cui valore è il testo
 * del messaggio di successo; un errore diventa il messaggio di errore. Restituisce [busy, result, run].
 * @returns {[boolean, Outcome | null, (fn: () => Outcome['text'] | Promise<Outcome['text']>) => Promise<void>]}
 */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(/** @type {Outcome | null} */ (null));
  const run = async (/** @type {() => Outcome['text'] | Promise<Outcome['text']>} */ fn) => {
    setBusy(true);
    setResult(null);
    try {
      setResult({ ok: true, text: await fn() });
    } catch (err) {
      setResult({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };
  return [busy, result, run];
}
