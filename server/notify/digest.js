import { computeHealthScore } from '../../shared/health.js';
import { CHANNELS } from './settings.js';
import { log } from '../lib/log.js';

const DIGEST_SENT_KEY = 'lastDigestWeek';
const TZ = 'Europe/Rome';

const ROME_CLOCK_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const WD_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function romeClock(now = new Date()) {
  const parts = ROME_CLOCK_FMT.formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value || '';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  return {
    weekday: WD_MAP[get('weekday')] ?? now.getDay(),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    weekTag: `${year}-${month}-${day}`,
  };
}

/** Costruisce il riepilogo esecutivo settimanale della flotta Proxmox pronto per Telegram / Email / Webhook. */
export function buildDigestMessage({ servers, summary, thresholds, slaById = {}, publicUrl = '' }) {
  const active = servers.filter((s) => !s.pending && s.enabled !== false);
  const health = computeHealthScore(active, thresholds);
  const uptimes = active
    .map((s) => slaById[s.id]?.uptime30d)
    .filter((v) => typeof v === 'number' && Number.isFinite(v));
  const avgUptime = uptimes.length
    ? `${(uptimes.reduce((a, b) => a + b, 0) / uptimes.length).toFixed(2)}%`
    : 'N/D';

  const expiringCerts = summary?.certs?.expiring || 0;
  const failedDisks = summary?.disks?.failed || 0;
  const raidProblems = summary?.raid?.problems || 0;
  const offlineServers = summary?.servers?.offline || 0;
  const totalServers = summary?.servers?.total || active.length;
  const onlineServers = summary?.servers?.online || 0;

  const badge = health.score >= 90 ? '🟢' : health.score >= 65 ? '🟡' : '🔴';
  const subject = `${badge} ProxPulse · Report settimanale (Salute ${health.score}/100 · Uptime ${avgUptime})`;
  const lines = [
    `📊 REPORT SETTIMANALE INFRASTRUTTURA PROXMOX`,
    ``,
    `• Salute globale: ${health.score}/100 (${health.label})`,
    `• Uptime medio 30 giorni: ${avgUptime}`,
    `• Server online: ${onlineServers}/${totalServers}${offlineServers ? ` (${offlineServers} offline!)` : ' (tutti operativi)'}`,
    `• Dischi fisici: ${failedDisks ? `${failedDisks} guasti da sostituire!` : `${summary?.disks?.ok || 0}/${summary?.disks?.total || 0} sani`}`,
    `• Array RAID & ZFS: ${raidProblems ? `${raidProblems} con problemi!` : `${summary?.raid?.ok || 0}/${summary?.raid?.total || 0} integri`}`,
    `• Certificati TLS: ${expiringCerts ? `${expiringCerts} in scadenza` : 'tutti validi'}`,
  ];
  const problemServers = active.filter((s) => s.status === 'critical' || s.status === 'offline');
  if (problemServers.length) {
    lines.push('', '⚠️ Sedi/Server da controllare:');
    for (const s of problemServers.slice(0, 6)) {
      const top = (s.issues || []).find((i) => i.severity !== 'info');
      lines.push(`  - ${s.site ? `${s.site} · ` : ''}${s.name}: ${top ? top.message : s.status}`);
    }
  }
  if (publicUrl) lines.push('', `Apri il pannello: ${publicUrl}`);
  return { subject, text: lines.join('\n'), events: [] };
}

/**
 * Servizio Digest settimanale automatico (0% carico sugli agent).
 * Invia una sola volta alla settimana nel giorno e orario scelti (fuso Europe/Rome).
 */
export function createDigest({ settings, notifySettings, channels, getOverviewData, publicUrl = '' }) {
  let sending = false;

  async function sendToActive(msg) {
    const cfg = notifySettings.getSettings();
    const active = CHANNELS.filter((ch) => cfg[ch]?.enabled);
    if (!active.length)
      throw new Error('Attiva almeno un canale (Telegram, Email o Webhook) prima di inviare');
    const results = await Promise.allSettled(active.map((ch) => channels.senders[ch](cfg[ch], msg)));
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length === active.length) {
      throw new Error(failed[0].reason?.message || 'Invio report fallito su tutti i canali');
    }
    return { sent: active.length - failed.length, total: active.length };
  }

  async function sendNow() {
    const data = getOverviewData();
    const msg = buildDigestMessage({ ...data, publicUrl });
    return sendToActive(msg);
  }

  async function maybeSend(now = new Date()) {
    if (sending) return false;
    const cfg = notifySettings.getSettings();
    const d = cfg.rules?.digest;
    if (!d?.enabled) return false;
    const active = CHANNELS.filter((ch) => cfg[ch]?.enabled);
    if (!active.length) return false;

    const clock = romeClock(now);
    if (clock.weekday !== Number(d.weekday ?? 1)) return false;
    const [hh, mm] = String(d.time || '08:30')
      .split(':')
      .map(Number);
    const curMin = clock.hour * 60 + clock.minute;
    const targetMin = (hh || 0) * 60 + (mm || 0);
    // finestra di 30 minuti dopo l'orario scelto per resistere a brevi riavvii della VPS
    if (curMin < targetMin || curMin > targetMin + 30) return false;
    if (settings.get(DIGEST_SENT_KEY) === clock.weekTag) return false;

    sending = true;
    try {
      await sendNow();
      settings.set(DIGEST_SENT_KEY, clock.weekTag);
      log.info(`[digest] Report settimanale inviato con successo (${clock.weekTag})`);
      return true;
    } catch (err) {
      log.warn(`[digest] Invio report settimanale non riuscito: ${err.message}`);
      return false;
    } finally {
      sending = false;
    }
  }

  return { maybeSend, sendNow };
}
