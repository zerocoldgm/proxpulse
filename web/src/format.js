export function bytes(n, digits = 1) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  let v = Number(n);
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : v >= 100 ? 0 : digits)} ${units[i]}`;
}

export function pct(used, total) {
  if (!total) return 0;
  return Math.min(100, (used / total) * 100);
}

export function uptime(sec) {
  if (!sec) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d) return `${d}g ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

export function ago(iso) {
  if (!iso) return 'mai';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 5) return 'adesso';
  if (s < 60) return `${s}s fa`;
  if (s < 3600) return `${Math.floor(s / 60)} min fa`;
  if (s < 86400) return `${Math.floor(s / 3600)} h fa`;
  return `${Math.floor(s / 86400)} g fa`;
}

export function dateTime(v) {
  if (!v) return '—';
  const d = typeof v === 'number' ? new Date(v * 1000) : new Date(v);
  return d.toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
}

/** Ora di fine (es. della manutenzione): "14:30" se è oggi, altrimenti anche il giorno. */
export function until(iso) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return time;
  return `${d.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' })} ${time}`;
}

export const STATUS_LABEL = {
  ok: 'Operativo',
  warning: 'Attenzione',
  critical: 'Critico',
  offline: 'Offline',
  pending: 'In verifica',
  disabled: 'Disattivato',
};

export const CATEGORY_LABEL = {
  server: 'Server',
  node: 'Nodo',
  cluster: 'Cluster',
  disk: 'Disco',
  raid: 'RAID / ZFS',
  storage: 'Storage',
  task: 'Backup / Task',
  collector: 'Raccolta dati',
  hwraid: 'RAID hardware',
  agent: 'Agent RAID',
  proxpulse: 'Backup di ProxPulse',
  backup: 'Backup VM/CT',
};
