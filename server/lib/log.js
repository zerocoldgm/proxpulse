/** Logger minimale con timestamp: niente dipendenze, output leggibile con `docker logs`. */
const write = (level, args) => {
  const line = [new Date().toISOString(), level.padEnd(5), ...args].join(' ');
  (level === 'ERROR' || level === 'WARN' ? console.error : console.log)(line);
};

const cleanLine = (v) =>
  String(v ?? '')
    .replace(/[\r\n]+/g, ' ')
    .trim();

export const log = {
  info: (...a) => write('INFO', a),
  warn: (...a) => write('WARN', a),
  error: (...a) => write('ERROR', a),
  /** Eventi di sicurezza (login falliti, token rifiutati): formato stabile su singola riga per fail2ban. */
  security: (event, ip, detail = '') =>
    write(
      'SEC',
      [`event=${cleanLine(event)}`, `ip=${cleanLine(ip)}`, detail ? cleanLine(detail) : ''].filter(Boolean),
    ),
};
