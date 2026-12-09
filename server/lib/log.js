/** Logger minimale con timestamp: niente dipendenze, output leggibile con `docker logs`. */
const write = (level, args) => {
  const line = [new Date().toISOString(), level.padEnd(5), ...args].join(' ');
  (level === 'ERROR' || level === 'WARN' ? console.error : console.log)(line);
};

export const log = {
  info: (...a) => write('INFO', a),
  warn: (...a) => write('WARN', a),
  error: (...a) => write('ERROR', a),
  /** Eventi di sicurezza (login falliti, token rifiutati): formato stabile, utilizzabile da fail2ban. */
  security: (event, ip, detail = '') => write('SEC', [`event=${event}`, `ip=${ip}`, detail].filter(Boolean)),
};
