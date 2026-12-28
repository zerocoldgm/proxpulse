// @ts-check
import fs from 'node:fs';
import { AGENT_VERSION, isOutdated } from '../agent/report.js';
import { AGENT_SCRIPT } from '../agent/scripts.js';
import { fingerprint, normalizeSignature, parsePublicKey, verifySignature } from '../security/sshsig.js';

const KEY = 'agentSigning';
/** Scopo dichiarato nella firma: una firma fatta per altro (es. un commit git) non vale. */
export const SIGN_NAMESPACE = 'proxpulse-agent';
/** Una richiesta di aggiornamento resta valida un'ora: i nodi la ricevono al primo invio. */
const REQUEST_MS = 60 * 60 * 1000;

/** Errore da mostrare a chi sta impostando la chiave o caricando la firma. */
export class AgentUpdateError extends Error {}

/**
 * Controlla chiave e firma lette da un backup, prima di applicarlo.
 * @param {any} data
 * @returns {{ key: string, signature: string | null, signedAt: string | null }}
 */
export function validateImportedSigning(data) {
  const key = parsePublicKey(data?.key);
  if (!key) throw new AgentUpdateError('chiave di firma degli agent non valida');
  const signature = normalizeSignature(data.signature);
  const at = signature && typeof data.signedAt === 'string' ? new Date(data.signedAt) : null;
  return { key, signature, signedAt: at && !Number.isNaN(at.getTime()) ? at.toISOString() : null };
}

/**
 * Aggiornamento degli agent dal pannello.
 *
 * La regola di sicurezza sta sui nodi, non qui: un nodo installa solo uno script firmato con la
 * chiave che gli è stata data all'installazione, e la chiave privata non arriva mai su questo server.
 * Qui si conservano la chiave pubblica (finisce nel comando di installazione) e la firma della
 * versione attuale, e si ricorda per quali server è stato chiesto l'aggiornamento. Chi prendesse il
 * controllo di ProxPulse potrebbe solo riproporre una versione già firmata.
 *
 * Chiave e firma stanno in settings.json e nel backup; le richieste in memoria (dopo un riavvio si richiedono).
 *
 * @param {object} deps
 * @param {{ get: (key: string) => any, set: (key: string, value: any) => void }} deps.settings
 * @param {string} [deps.script]     script dell'agent distribuito ai nodi
 * @param {() => number} [deps.now]
 */
export function createAgentUpdates({ settings, script = AGENT_SCRIPT, now = Date.now }) {
  const message = fs.readFileSync(script);
  /** @returns {{ key: string | null, signature: string | null, signedAt: string | null }} */
  const saved = () => ({ key: null, signature: null, signedAt: null, ...settings.get(KEY) });
  const matches = (/** @type {string | null} */ key, /** @type {string | null} */ signature) =>
    Boolean(
      key && signature && verifySignature({ signature, message, keyBlob: key, namespace: SIGN_NAMESPACE }),
    );
  // Lazy: non legge settings.json dentro createServices() (permette ripristino CLI anche con settings.json corrotto)
  /** @type {boolean | null} */
  let signed = null;
  const isSigned = () => {
    if (signed === null) {
      const s = saved();
      signed = matches(s.key, s.signature);
    }
    return signed;
  };
  /** @type {Map<string, number>} server per cui è stato chiesto l'aggiornamento → quando */
  const requests = new Map();

  function save(/** @type {Partial<ReturnType<typeof saved>>} */ change) {
    const next = { ...saved(), ...change };
    settings.set(KEY, next);
    signed = matches(next.key, next.signature);
  }
  const requestedAt = (/** @type {string} */ serverId) => {
    const at = requests.get(serverId);
    if (at === undefined) return null;
    if (now() - at > REQUEST_MS) {
      requests.delete(serverId);
      return null;
    }
    return at;
  };

  /** Vero se questo nodo installerebbe la versione attuale: è indietro e usa la chiave impostata qui. */
  const accepts = (/** @type {{ agentVersion: number, updateKey?: string }} */ report) =>
    isSigned() &&
    isOutdated(report.agentVersion) &&
    Boolean(report.updateKey) &&
    report.updateKey === saved().key;

  return {
    /** Stato da mostrare nella pagina Agent. */
    describe() {
      const { key, signedAt } = saved();
      const ok = isSigned();
      return {
        key,
        fingerprint: key && fingerprint(key),
        version: AGENT_VERSION,
        signed: ok,
        signedAt: ok ? signedAt : null,
      };
    },

    /** Chiave pubblica da mettere nel comando di installazione (null = aggiornamento dal pannello non usato). */
    key: () => saved().key,

    /** Firma dello script attuale, da servire ai nodi; null se manca o non è più valida. */
    signature: () => (isSigned() ? saved().signature : null),

    /**
     * Imposta la chiave pubblica di firma (o la toglie, con un testo vuoto). Cambiarla invalida la firma:
     * i nodi già installati continuano ad accettare solo la chiave che hanno ricevuto.
     * @param {unknown} text  riga del file .pub
     */
    setKey(text) {
      if (text === null || text === undefined || text === '')
        return save({ key: null, signature: null, signedAt: null });
      const key = parsePublicKey(text);
      if (!key)
        throw new AgentUpdateError(
          'Chiave non riconosciuta: incolla la riga del file proxpulse-firma.pub (inizia con ssh-ed25519)',
        );
      if (key !== saved().key) save({ key, signature: null, signedAt: null });
    },

    /**
     * Salva la firma dello script dell'agent di questa versione, dopo averla controllata.
     * @param {unknown} text  contenuto del file .sig
     */
    setSignature(text) {
      const { key } = saved();
      if (!key) throw new AgentUpdateError('Imposta prima la chiave di firma');
      const signature = normalizeSignature(text);
      if (!signature)
        throw new AgentUpdateError(
          'Firma non riconosciuta: incolla tutto il file .sig, dalla riga BEGIN SSH SIGNATURE alla riga END',
        );
      if (!matches(key, signature))
        throw new AgentUpdateError(
          `La firma non corrisponde all'agent versione ${AGENT_VERSION} di questo ProxPulse: controlla di aver ` +
            'firmato il file scaricato da GitHub con la chiave impostata qui, e che ProxPulse sia aggiornato',
        );
      save({ signature, signedAt: new Date(now()).toISOString() });
    },

    accepts,

    /** Chiave e firma da mettere nel backup, o null se l'aggiornamento dal pannello non è usato. */
    exportSigning: () => (saved().key ? saved() : null),

    /**
     * Riprende chiave e firma da un backup: su un altro server i nodi continuano ad accettare gli
     * aggiornamenti. La firma torna valida solo se lo script è lo stesso di quando è stata fatta.
     * @param {ReturnType<typeof validateImportedSigning>} signing  già controllate
     */
    restoreSigning: (signing) => save(signing),

    /** Chiede l'aggiornamento dei nodi di un server: lo ricevono al prossimo invio. */
    request(/** @type {string} */ serverId) {
      if (!isSigned()) throw new AgentUpdateError(`L'agent versione ${AGENT_VERSION} non è ancora firmato`);
      requests.set(serverId, now());
    },

    /** Elimina eventuali richieste in sospeso per un server rimosso. */
    forget(/** @type {string} */ serverId) {
      requests.delete(serverId);
    },

    /** Quando è stato chiesto l'aggiornamento di un server (ISO), o null se non c'è una richiesta valida. */
    requestedAt: (/** @type {string} */ serverId) => {
      const at = requestedAt(serverId);
      return at === null ? null : new Date(at).toISOString();
    },

    /** Versione da proporre al nodo che ha appena inviato un report, o null. */
    offer: (
      /** @type {string} */ serverId,
      /** @type {{ agentVersion: number, updateKey?: string }} */ report,
    ) => (requestedAt(serverId) !== null && accepts(report) ? AGENT_VERSION : null),
  };
}
