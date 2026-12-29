import { text } from '../lib/clean.js';
import { lines, parseTempC } from './hwraid/common.js';
import { parseStorcli } from './hwraid/storcli.js';
import { parseSsacli } from './hwraid/ssacli.js';
import { parseArcconf } from './hwraid/arcconf.js';
import { parseMdstat } from './hwraid/mdadm.js';

/**
 * Interpreta l'output dei tool RAID inviato dall'agent (storcli/perccli, ssacli, arcconf, /proc/mdstat).
 * Tutta la logica è lato server: aggiornare ProxPulse aggiorna anche l'interpretazione,
 * senza reinstallare gli agent.
 */
export { parseTempC };

/* ---------------- Controller rilevati ma strumenti mancanti ---------------- */

export const TOOL_HINTS = {
  storcli:
    'Installa StorCLI (Broadcom) o PERCCLI (Dell): scarica il pacchetto .deb dal sito del produttore e installalo con "dpkg -i". Poi attendi 1 minuto.',
  ssacli:
    'Installa ssacli dal repository HPE "MCP" (vedi README, sezione RAID hardware). Poi attendi 1 minuto.',
  arcconf: 'Installa arcconf (Microchip/Adaptec) dal sito del produttore. Poi attendi 1 minuto.',
};

const TOOL_FAMILY = { storcli: /storcli|perccli/, ssacli: /ssacli|hpssacli/, arcconf: /arcconf/ };

function detectControllers(lspci, tools) {
  const detected = [];
  for (const line of lines(lspci)) {
    if (!/RAID bus controller/i.test(line)) continue;
    let tool, vendor;
    if (/megaraid|perc|lsi|broadcom|avago/i.test(line))
      [tool, vendor] = ['storcli', 'Broadcom / LSI / Dell PERC'];
    else if (/smart array|hewlett|hpe/i.test(line)) [tool, vendor] = ['ssacli', 'HPE Smart Array'];
    else if (/adaptec|microsemi|pmc-sierra|microchip/i.test(line))
      [tool, vendor] = ['arcconf', 'Adaptec / Microchip'];
    else continue; // es. Intel RST / AMD RAID: gestiti come mdadm o non supportati
    const description = line.replace(/^\S+\s+RAID bus controller(?: \[\w+\])?:\s*/i, '').trim();
    detected.push({ vendor, tool, description, installed: tools.some((t) => TOOL_FAMILY[tool].test(t)) });
  }
  // un controller per tool basta per il suggerimento
  const seen = new Set();
  return detected.filter((d) => (seen.has(d.tool) ? false : seen.add(d.tool)));
}

/** Estrae lo stato RAID hardware/mdadm dalle sezioni del report (Map nome -> testo). */
export function parseHwRaid(sections) {
  const get = (k) => sections.get(k);
  const tools = text(get('tools'), 200).split(/\s+/).filter(Boolean);
  const res = { controllers: [], arrays: [], drives: [], errors: [] };
  // un tool con un output inatteso non deve far perdere il resto del report
  const parse = (tool, fn) => {
    try {
      fn();
    } catch {
      res.errors.push(`${tool}: output non interpretabile`);
    }
  };
  if (sections.has('storcli_ctrl'))
    parse('storcli', () => parseStorcli(get('storcli_ctrl'), get('storcli_pd'), res));
  if (sections.has('ssacli_status') || sections.has('ssacli_config') || sections.has('ssacli_detail'))
    parse('ssacli', () => parseSsacli(get('ssacli_status'), get('ssacli_config'), get('ssacli_detail'), res));
  parse('arcconf', () => parseArcconf(sections, res));
  if (get('mdstat')) parse('mdadm', () => parseMdstat(get('mdstat'), res));
  const detected = detectControllers(get('lspci'), tools);
  const missingTools = detected.filter((d) => !d.installed).map((d) => ({ ...d, hint: TOOL_HINTS[d.tool] }));
  return { tools, detected, missingTools, ...res };
}

/** Vero se il nodo ha qualcosa da mostrare nella sezione RAID hardware. */
export const hasHwRaid = (hw) =>
  Boolean(hw && (hw.controllers.length || hw.missingTools.length || hw.errors.length));
