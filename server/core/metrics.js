import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../lib/files.js';
import { readJsonStrict } from '../lib/store.js';
import { log } from '../lib/log.js';

/**
 * Storico di spazio occupato e usura degli SSD, per i grafici e le previsioni.
 *
 * Un file per sede (data/metrics/<id>.json) con una serie per storage, pool ZFS e SSD:
 *   hourly  un punto all'ora per gli ultimi 14 giorni
 *   daily   un punto al giorno (l'ultimo valore del giorno) per circa 13 mesi
 * Punto spazio: [ms, usato, totale]; punto usura: [ms, vita residua %].
 */
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const HOURLY_DAYS = 14;
const DAILY_DAYS = 400;
const SAVE_EVERY_MS = 10 * 60 * 1000;
const UUID_RE = /^[0-9a-f-]{36}$/;

/** Valori da registrare per uno snapshot: storage, pool ZFS, CPU/RAM nodi, temp max dischi e usura SSD. */
export function samplesFrom(snap) {
  const multiNode = new Set((snap.nodes || []).map((n) => n.name)).size > 1;
  const out = [];
  for (const s of snap.storages || []) {
    if (!s.total || s.used === null || s.used === undefined) continue;
    const where = s.shared ? '*' : s.node;
    out.push({
      key: `st|${where}|${s.name}`,
      kind: 'space',
      label: `Storage ${s.name}${multiNode && !s.shared ? ` · ${s.node}` : ''}`,
      name: s.name,
      node: s.shared ? null : s.node,
      value: [s.used, s.total],
    });
  }
  for (const p of snap.pools || []) {
    if (!p.size || p.alloc === null) continue;
    out.push({
      key: `zp|${p.node}|${p.name}`,
      kind: 'space',
      label: `Pool ZFS ${p.name}${multiNode ? ` · ${p.node}` : ''}`,
      name: p.name,
      node: p.node,
      value: [p.alloc, p.size],
    });
  }
  for (const n of snap.nodes || []) {
    if (!n.online) continue;
    if (typeof n.cpu === 'number' && Number.isFinite(n.cpu)) {
      out.push({
        key: `cpu|${n.name}`,
        kind: 'cpu',
        label: `CPU${multiNode ? ` · ${n.name}` : ''}`,
        name: n.name,
        node: n.name,
        value: [Math.max(0, Math.min(100, Math.round(n.cpu * 100)))],
      });
    }
    if (n.maxmem && typeof n.mem === 'number' && Number.isFinite(n.mem)) {
      out.push({
        key: `ram|${n.name}`,
        kind: 'ram',
        label: `RAM${multiNode ? ` · ${n.name}` : ''}`,
        name: n.name,
        node: n.name,
        value: [Math.max(0, Math.min(100, Math.round((n.mem / n.maxmem) * 100)))],
      });
    }
  }
  // Temperatura massima dei dischi fisici per nodo (SMART + controller RAID hardware)
  const maxTempByNode = new Map();
  for (const d of snap.disks || []) {
    if (typeof d.temp === 'number' && Number.isFinite(d.temp)) {
      const prev = maxTempByNode.get(d.node);
      if (prev === undefined || d.temp > prev) maxTempByNode.set(d.node, Math.round(d.temp));
    }
  }
  for (const h of snap.hwraid || []) {
    for (const d of h.drives || []) {
      if (typeof d.tempC === 'number' && Number.isFinite(d.tempC)) {
        const prev = maxTempByNode.get(h.node);
        if (prev === undefined || d.tempC > prev) maxTempByNode.set(h.node, Math.round(d.tempC));
      }
    }
  }
  for (const [node, tempC] of maxTempByNode) {
    out.push({
      key: `tmp|${node}`,
      kind: 'temp',
      label: `Temp. max dischi${multiNode ? ` · ${node}` : ''}`,
      name: node,
      node,
      value: [tempC],
    });
  }
  for (const d of snap.disks || []) {
    if (d.wearout === null || d.wearout === undefined) continue;
    out.push({
      key: `wr|${d.serial || `${d.node}:${d.devpath}`}`,
      kind: 'wear',
      label: `${d.devpath} · ${[d.vendor, d.model].filter(Boolean).join(' ') || 'SSD'}${multiNode ? ` · ${d.node}` : ''}`,
      name: d.devpath,
      node: d.node,
      value: [d.wearout],
    });
  }
  return out;
}

/** Sposta nei giornalieri i punti orari più vecchi di 14 giorni e scarta quelli oltre ~13 mesi. */
function compact(series, now) {
  const hourlyFrom = now - HOURLY_DAYS * DAY;
  while (series.hourly.length && series.hourly[0][0] < hourlyFrom) {
    const p = series.hourly.shift();
    const day = Math.floor(p[0] / DAY) * DAY;
    if (series.daily.at(-1)?.[0] === day) series.daily[series.daily.length - 1] = [day, ...p.slice(1)];
    else series.daily.push([day, ...p.slice(1)]);
  }
  const dailyFrom = now - DAILY_DAYS * DAY;
  while (series.daily.length && series.daily[0][0] < dailyFrom) series.daily.shift();
}

/** Retta dei minimi quadrati: pendenza (per ms) e R² (quanto bene la retta spiega i dati). */
export function linearFit(points) {
  const n = points.length;
  if (n < 2) return null;
  const mx = points.reduce((a, p) => a + p[0], 0) / n;
  const my = points.reduce((a, p) => a + p[1], 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const [x, y] of points) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
  }
  if (!sxx) return null;
  const slope = sxy / sxx;
  return { slope, r2: syy ? (sxy * sxy) / (sxx * syy) : 1 };
}

/**
 * Previsione per una serie:
 *   spazio  crescita al giorno sugli ultimi 14 giorni e giorni stimati prima del pieno
 *   usura   consumo al mese su tutto lo storico (almeno 30 giorni)
 */
export function forecast(series, now = Date.now()) {
  if (series.kind === 'space') {
    const pts = series.hourly.filter((p) => p[0] >= now - HOURLY_DAYS * DAY);
    if (pts.length < 24 || pts.at(-1)[0] - pts[0][0] < 2 * DAY) return null;
    const fit = linearFit(pts.map((p) => [p[0], p[1]]));
    if (!fit) return null;
    const [, used, total] = pts.at(-1);
    const perDay = fit.slope * DAY;
    const daysToFull = perDay > 0 ? Math.max(0, Math.round((total - used) / perDay)) : null;
    return { perDay, daysToFull, r2: Number(fit.r2.toFixed(2)), used, total };
  }
  if (series.kind !== 'wear') return null;
  const pts = [...series.daily, ...series.hourly];
  if (pts.length < 2 || pts.at(-1)[0] - pts[0][0] < 30 * DAY) return null;
  const fit = linearFit(pts.map((p) => [p[0], p[1]]));
  if (!fit) return null;
  const perMonth = fit.slope * 30 * DAY;
  const wear = pts.at(-1)[1];
  return {
    perMonth: Number(perMonth.toFixed(2)),
    monthsLeft: perMonth < 0 ? Math.round(wear / -perMonth) : null,
    r2: Number(fit.r2.toFixed(2)),
  };
}

/** Storico dei server nella cartella `dir` (data/metrics); `thresholds` (oggetto o funzione) per gli avvisi. */
export function createMetrics({ dir, thresholds }) {
  const getThresholds = typeof thresholds === 'function' ? thresholds : () => thresholds;
  const cache = new Map(); // serverId -> { series, savedAt, dirty }
  const file = (id) => path.join(dir, `${id}.json`);

  /**
   * Storico di un server. Un file danneggiato non blocca ProxPulse: viene messo da parte
   * (<id>.json.corrupt) e lo storico di quel server riparte da zero.
   */
  function read(id) {
    try {
      return readJsonStrict(file(id))?.series || {};
    } catch (err) {
      log.warn(`[metriche] ${err.message}: storico di ${id} azzerato, copia in ${id}.json.corrupt`);
      fs.renameSync(file(id), `${file(id)}.corrupt`);
      return {};
    }
  }

  function load(id) {
    if (!cache.has(id)) cache.set(id, { series: read(id), savedAt: 0, dirty: false });
    return cache.get(id);
  }

  function persist(id, entry, now) {
    writeJsonAtomic(file(id), { v: 1, series: entry.series });
    entry.savedAt = now;
    entry.dirty = false;
  }

  const MAX_SERIES = 500;

  function pruneSeries(entry, now) {
    const keys = Object.keys(entry.series);
    for (const k of keys) {
      const s = entry.series[k];
      compact(s, now);
      if (!s.hourly.length && !s.daily.length) delete entry.series[k];
    }
    const remaining = Object.keys(entry.series);
    if (remaining.length > MAX_SERIES) {
      const lastTs = (s) => s.hourly.at(-1)?.[0] ?? s.daily.at(-1)?.[0] ?? 0;
      remaining
        .sort((a, b) => lastTs(entry.series[a]) - lastTs(entry.series[b]))
        .slice(0, remaining.length - MAX_SERIES)
        .forEach((k) => delete entry.series[k]);
    }
  }

  /** Aggiunge i valori attuali (un punto per ora: nella stessa ora vince l'ultimo). */
  function record(serverId, snap, now = Date.now()) {
    if (!UUID_RE.test(serverId) || !snap.reachable) return;
    const entry = load(serverId);
    const hour = Math.floor(now / HOUR) * HOUR;
    for (const s of samplesFrom(snap)) {
      const series = (entry.series[s.key] ??= { kind: s.kind, hourly: [], daily: [] });
      Object.assign(series, { label: s.label, name: s.name, node: s.node });
      const point = [hour, ...s.value];
      const lastHour = series.hourly.at(-1)?.[0] ?? 0;
      if (hour < lastHour) continue; // orologio tornato indietro: niente punti fuori ordine
      if (lastHour === hour) series.hourly[series.hourly.length - 1] = point;
      else series.hourly.push(point);
      compact(series, now);
      entry.dirty = true;
    }
    if (entry.dirty && now - entry.savedAt >= SAVE_EVERY_MS) {
      pruneSeries(entry, now);
      persist(serverId, entry, now);
    }
  }

  /**
   * Storage e pool che si riempiranno: per ogni serie di spazio con una crescita chiara.
   * `alert` = entro FORECAST_DAYS giorni e ancora sotto la soglia di "attenzione" (sopra c'è già l'avviso).
   */
  function spaceForecasts(serverId, now = Date.now()) {
    if (!UUID_RE.test(serverId)) return [];
    const t = getThresholds();
    const out = [];
    for (const [key, series] of Object.entries(load(serverId).series)) {
      if (series.kind !== 'space' || series.hourly.at(-1)?.[0] < now - 2 * HOUR) continue;
      const f = forecast(series, now);
      if (!f || f.daysToFull === null || f.daysToFull > 365) continue;
      const pct = (f.used / f.total) * 100;
      out.push({
        key,
        label: series.label,
        name: series.name,
        node: series.node,
        pct: Math.round(pct),
        daysToFull: f.daysToFull,
        perDay: f.perDay,
        alert: f.daysToFull <= t.forecastDays && f.r2 >= 0.6 && pct < t.storageWarn,
      });
    }
    return out.sort((a, b) => a.daysToFull - b.daysToFull);
  }

  /**
   * Serie per i grafici. range "14d": punti orari; "1y": punti giornalieri (anche dagli orari recenti).
   * Spazio in percentuale, con usato e totale per il dettaglio.
   */
  function getMetrics(serverId, range = '14d', now = Date.now()) {
    if (!UUID_RE.test(serverId)) return [];
    const out = [];
    for (const [key, series] of Object.entries(load(serverId).series)) {
      let pts;
      if (range === '1y') {
        const byDay = new Map(series.daily.map((p) => [p[0], p]));
        for (const p of series.hourly)
          byDay.set(Math.floor(p[0] / DAY) * DAY, [Math.floor(p[0] / DAY) * DAY, ...p.slice(1)]);
        pts = [...byDay.values()].filter((p) => p[0] >= now - 365 * DAY).sort((a, b) => a[0] - b[0]);
      } else pts = series.hourly.filter((p) => p[0] >= now - HOURLY_DAYS * DAY);
      if (!pts.length) continue;
      out.push({
        key,
        kind: series.kind,
        label: series.label,
        node: series.node,
        points:
          series.kind === 'space'
            ? pts.map(([t, used, total]) => [t, Number(((used / total) * 100).toFixed(2)), used, total])
            : pts.map(([t, val]) => [t, val]),
        forecast: forecast(series, now),
      });
    }
    const order = { space: 0, cpu: 1, ram: 2, temp: 3, wear: 4 };
    return out.sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9) || a.label.localeCompare(b.label));
  }

  /** Scrive su disco le serie non ancora salvate (all'arresto, con gli altri dati), isolando gli errori. */
  function flushMetrics(now = Date.now()) {
    for (const [id, entry] of cache) {
      if (!entry.dirty) continue;
      try {
        persist(id, entry, now);
      } catch (err) {
        log.error(`[metriche] salvataggio di ${id} non riuscito: ${err.message}`);
      }
    }
  }

  /** Sede eliminata: via anche il suo storico. */
  function forgetMetrics(serverId) {
    cache.delete(serverId);
    if (UUID_RE.test(serverId)) fs.rmSync(file(serverId), { force: true });
  }

  /** Sostituisce lo storico di una serie (storico simulato della demo, test). */
  function setSeries(serverId, key, series) {
    load(serverId).series[key] = series;
    load(serverId).dirty = true;
  }

  return {
    record,
    spaceForecasts,
    getMetrics,
    flushMetrics,
    forgetMetrics,
    setSeries,
  };
}
