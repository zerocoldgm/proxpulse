/**
 * Logger minimale senza dipendenze con supporto opzionale a:
 *  - LOG_LEVEL=debug|info|warn|error (predefinito: info)
 *  - LOG_FORMAT=text|json (predefinito: text leggibile in `docker logs`; `json` per Loki/ELK)
 * Gli eventi `log.security` vengono sempre emessi in formato stabile su singola riga per fail2ban.
 */
const LEVEL_WEIGHT = { DEBUG: 10, INFO: 20, WARN: 30, ERROR: 40, SEC: 50 };

const currentLevel = () => {
  const raw = String(process.env.LOG_LEVEL || 'info')
    .trim()
    .toUpperCase();
  return LEVEL_WEIGHT[raw] ?? LEVEL_WEIGHT.INFO;
};

const currentFormat = () =>
  String(process.env.LOG_FORMAT || 'text')
    .trim()
    .toLowerCase() === 'json'
    ? 'json'
    : 'text';

const cleanLine = (v) =>
  String(v ?? '')
    .replace(/[\r\n]+/g, ' ')
    .trim();

export function formatLogLine(
  level,
  args,
  { format = currentFormat(), now = new Date(), extra = null } = {},
) {
  const ts = now.toISOString();
  if (format === 'json') {
    const payload = {
      ts,
      level: level.toLowerCase(),
      msg: args.map((a) => (typeof a === 'string' ? a : String(a))).join(' '),
      ...(extra || {}),
    };
    return JSON.stringify(payload);
  }
  return [ts, level.padEnd(5), ...args].join(' ');
}

const write = (level, args, extra = null) => {
  if ((LEVEL_WEIGHT[level] ?? 20) < currentLevel()) return;
  const line = formatLogLine(level, args, { extra });
  (level === 'ERROR' || level === 'WARN' ? console.error : console.log)(line);
};

export const log = {
  debug: (...a) => write('DEBUG', a),
  info: (...a) => write('INFO', a),
  warn: (...a) => write('WARN', a),
  error: (...a) => write('ERROR', a),
  /** Eventi di sicurezza (login falliti, token rifiutati): sempre scritti, compatibili con fail2ban. */
  security: (event, ip, detail = '') => {
    const cleanEvent = cleanLine(event);
    const cleanIp = cleanLine(ip);
    const cleanDetail = detail ? cleanLine(detail) : '';
    write('SEC', [`event=${cleanEvent}`, `ip=${cleanIp}`, cleanDetail].filter(Boolean), {
      event: cleanEvent,
      ip: cleanIp,
      ...(cleanDetail ? { detail: cleanDetail } : {}),
    });
  },
};
