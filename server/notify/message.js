import { config } from '../config.js';

/** Testo delle notifiche: oggetto breve e un blocco per ogni evento, dal più grave. */
const LABEL = {
  offline: '⚫ OFFLINE',
  critical: '🔴 CRITICO',
  warning: '🟠 ATTENZIONE',
};
const ORDER = { offline: 0, critical: 1, warning: 2 };
const icon = (severity) => (LABEL[severity] || '⚠️').split(' ')[0];
const KIND_ORDER = { open: 0, reminder: 1, resolved: 2 };

const fmt = (iso) =>
  new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });

function since(iso, now) {
  const h = Math.round((now - new Date(iso).getTime()) / 3600000);
  return h < 48 ? `da ${h} ore` : `da ${Math.round(h / 24)} giorni`;
}

function headline(e) {
  if (e.kind === 'resolved') return `🟢 RISOLTO · ${e.server}`;
  if (e.kind === 'reminder') return `🔁 ANCORA APERTO · ${e.server}`;
  return `${LABEL[e.severity] || e.severity} · ${e.server}`;
}

function details(e, now) {
  if (e.kind === 'resolved') return `Iniziato il ${fmt(e.firstSeen)}, risolto il ${fmt(e.at)}`;
  if (e.kind === 'reminder') return `Aperto dal ${fmt(e.firstSeen)} (${since(e.firstSeen, now)})`;
  if (e.afterMaintenance) return `Ancora presente alla fine della manutenzione (dal ${fmt(e.firstSeen)})`;
  return fmt(e.at);
}

function subjectFor(events) {
  const open = events.filter((e) => e.kind !== 'resolved');
  const servers = [...new Set(events.map((e) => e.server))];
  const where = servers.length === 1 ? servers[0] : `${servers.length} server`;
  if (!open.length)
    return `🟢 ProxPulse: ${events.length === 1 ? 'problema risolto' : `${events.length} problemi risolti`} · ${where}`;
  const worst = open[0];
  if (open.length === 1) return `${icon(worst.severity)} ProxPulse: ${worst.message} · ${worst.server}`;
  const crit = open.filter((e) => e.severity !== 'warning').length;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const what = crit
    ? plural(crit, 'problema critico', 'problemi critici')
    : plural(open.length, 'avviso', 'avvisi');
  return `${icon(worst.severity)} ProxPulse: ${what} · ${where}`;
}

export function buildMessage(events, now = Date.now()) {
  const sorted = [...events].sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || ORDER[a.severity] - ORDER[b.severity],
  );
  const text = (e) =>
    e.kind === 'resolved' && e.id === 'offline' ? 'Di nuovo online: i dati arrivano regolarmente' : e.message;
  const blocks = sorted.map((e) => [headline(e), text(e), details(e, now)].join('\n'));
  if (config.publicUrl) blocks.push(`Apri ProxPulse: ${config.publicUrl}/alerts`);
  return {
    subject: subjectFor(sorted).slice(0, 200),
    text: blocks.join('\n\n'),
    events: sorted.map(({ kind, severity, server, serverId, category, message, node, firstSeen, at }) => ({
      kind,
      severity,
      server,
      serverId,
      category,
      message,
      node,
      firstSeen,
      at,
    })),
  };
}
