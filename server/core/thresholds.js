// @ts-check

/**
 * Soglie dinamiche di monitoraggio e guardia anti-flapping, salvate in settings.json sopra ai
 * valori predefiniti di config.thresholds (.env). Modificabili dal pannello senza riavviare.
 */

const KEY = 'thresholds';

export class ThresholdsError extends Error {}

export const THRESHOLD_PRESETS = {
  conservative: {
    label: 'Conservativo',
    description: 'Avvisa in anticipo su temperature, spazio e certificati',
    values: {
      storageWarn: 80,
      storageCrit: 90,
      wearoutWarn: 25,
      wearoutCrit: 10,
      diskTempWarn: 50,
      diskTempCrit: 60,
      certWarnDays: 45,
      certCritDays: 14,
      guestBackupWarnHours: 24,
      guestBackupCritHours: 72,
      forecastDays: 21,
      flappingChecks: 2,
    },
  },
  standard: {
    label: 'Standard',
    description: 'Equilibrio consigliato per la maggior parte delle sedi Proxmox',
    values: {
      storageWarn: 85,
      storageCrit: 95,
      wearoutWarn: 20,
      wearoutCrit: 5,
      diskTempWarn: 55,
      diskTempCrit: 65,
      certWarnDays: 30,
      certCritDays: 7,
      guestBackupWarnHours: 48,
      guestBackupCritHours: 168,
      forecastDays: 14,
      flappingChecks: 2,
    },
  },
  tolerant: {
    label: 'Tollerante',
    description: 'Riduce gli avvisi non critici su sedi calde o molto cariche',
    values: {
      storageWarn: 90,
      storageCrit: 97,
      wearoutWarn: 15,
      wearoutCrit: 5,
      diskTempWarn: 60,
      diskTempCrit: 70,
      certWarnDays: 21,
      certCritDays: 5,
      guestBackupWarnHours: 72,
      guestBackupCritHours: 240,
      forecastDays: 7,
      flappingChecks: 3,
    },
  },
};

/** @type {Record<string, [number, number, string]>} */
const RULES = {
  storageWarn: [50, 98, 'Spazio storage attenzione (%)'],
  storageCrit: [60, 100, 'Spazio storage critico (%)'],
  wearoutWarn: [5, 80, 'Vita SSD attenzione (%)'],
  wearoutCrit: [0, 50, 'Vita SSD critica (%)'],
  diskTempWarn: [30, 90, 'Temperatura dischi attenzione (°C)'],
  diskTempCrit: [40, 110, 'Temperatura dischi critica (°C)'],
  certWarnDays: [3, 180, 'Certificati TLS attenzione (giorni)'],
  certCritDays: [1, 60, 'Certificati TLS critico (giorni)'],
  guestBackupWarnHours: [6, 720, 'Backup VM attenzione (ore)'],
  guestBackupCritHours: [12, 2160, 'Backup VM critico (ore)'],
  forecastDays: [1, 90, 'Previsione riempimento (giorni)'],
  flappingChecks: [1, 5, 'Letture consecutive anti-flapping'],
};

/**
 * @param {{ settings: { get: (k: string) => any, set: (k: string, v: any) => void }, defaults: Record<string, number> }} deps
 */
export function createThresholds({ settings, defaults }) {
  /** @type {Record<string, number>} */
  const base = { flappingChecks: 2, ...defaults };

  function get() {
    const saved = settings.get(KEY);
    if (!saved || typeof saved !== 'object') return { ...base };
    /** @type {Record<string, number>} */
    const merged = { ...base };
    for (const k of Object.keys(RULES)) {
      const n = Number(saved[k]);
      const [min, max] = RULES[k];
      if (Number.isFinite(n) && n >= min && n <= max) merged[k] = Math.round(n);
    }
    return merged;
  }

  /** Valida un oggetto soglie senza salvare; restituisce l'oggetto completo validato. */
  function validate(patch) {
    if (!patch || typeof patch !== 'object') throw new ThresholdsError('Dati soglie non validi');
    const next = get();
    for (const [k, [min, max, label]] of Object.entries(RULES)) {
      if (!(k in patch) || patch[k] === undefined || patch[k] === '') continue;
      const n = Number(patch[k]);
      if (!Number.isFinite(n) || n < min || n > max)
        throw new ThresholdsError(`${label}: inserisci un valore tra ${min} e ${max}`);
      next[k] = Math.round(n);
    }
    if (next.storageWarn >= next.storageCrit)
      throw new ThresholdsError('La soglia storage di attenzione deve essere inferiore a quella critica');
    if (next.wearoutCrit >= next.wearoutWarn)
      throw new ThresholdsError('La vita SSD critica deve essere inferiore a quella di attenzione');
    if (next.diskTempWarn >= next.diskTempCrit)
      throw new ThresholdsError('La temperatura dischi di attenzione deve essere inferiore a quella critica');
    if (next.certCritDays >= next.certWarnDays)
      throw new ThresholdsError('I giorni critici TLS devono essere inferiori a quelli di attenzione');
    if (next.guestBackupWarnHours >= next.guestBackupCritHours)
      throw new ThresholdsError('Le ore di attenzione backup devono essere inferiori a quelle critiche');

    const overrides = {};
    for (const k of Object.keys(RULES)) overrides[k] = next[k];
    return overrides;
  }

  /** @param {Record<string, unknown>} patch */
  function save(patch) {
    const overrides = validate(patch);
    settings.set(KEY, overrides);
    return get();
  }

  function reset() {
    settings.set(KEY, null);
    return get();
  }

  return { get, validate, save, reset, defaults: base, presets: THRESHOLD_PRESETS };
}
