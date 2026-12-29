// @ts-check
import { diskProblems } from '../../../shared/health.js';
import { smartErrorsText } from './format.js';

/** Dischi fisici: SMART FAILED, usura SSD, temperature e contatori pre-guasto. */
export function evaluateDisks(snapshot, t, add) {
  for (const d of snapshot.disks || []) {
    const label = `${d.devpath} (${[d.vendor, d.model].filter(Boolean).join(' ') || 'disco'}${d.serial ? `, S/N ${d.serial}` : ''})`;
    const where = { node: d.node, target: d.devpath };
    for (const p of diskProblems(d, t)) {
      if (p.kind === 'failed') add(p.severity, 'disk', `Disco guasto (SMART FAILED): ${label}`, where);
      else if (p.kind === 'worn') {
        if (p.severity === 'critical')
          add('critical', 'disk', `SSD a fine vita (${d.wearout}% residuo): ${label}`, where);
        else add('warning', 'disk', `SSD molto usurato (${d.wearout}% residuo): ${label}`, where);
      } else if (p.kind === 'hot') {
        const prefix = p.severity === 'critical' ? 'Temperatura disco critica' : 'Temperatura disco alta';
        add(p.severity, 'disk', `${prefix} (${p.temp}°C): ${label}`, {
          ...where,
          id: `disk-temp|${d.node}|${d.devpath}`,
        });
      } else if (p.kind === 'smart_errors') {
        add('warning', 'disk', `Errori SMART pre-guasto (${smartErrorsText(d)}): ${label}`, {
          ...where,
          id: `disk-smart|${d.node}|${d.devpath}`,
        });
      }
    }
  }
}
