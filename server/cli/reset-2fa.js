#!/usr/bin/env node
/**
 * Disattivazione di emergenza del 2FA (Authenticator) via SSH sulla VPS, a ProxPulse fermo:
 * utile se si perde o cambia lo smartphone e non si hanno più i codici di recupero.
 *
 *   docker compose exec proxpulse node server/cli/reset-2fa.js status
 *   docker compose stop proxpulse && docker compose run --rm proxpulse node server/cli/reset-2fa.js disable && docker compose start proxpulse
 */
import { createServices } from '../services.js';

const command = process.argv[2] || '';

function main() {
  const services = createServices();
  try {
    const { twoFactor, audit, store } = services;
    const st = twoFactor.status();
    if (command === 'status') {
      console.log(
        st.enabled
          ? `2FA attivo dal ${st.enabledAt} (codici di recupero residui: ${st.recoveryLeft})`
          : '2FA non attivo',
      );
      return;
    }
    if (command === 'disable') {
      if (!st.enabled) {
        console.log('2FA già disattivato.');
        return;
      }
      twoFactor.disable();
      audit.record({
        action: '2fa_disabled_cli',
        detail: 'Autenticazione a 2 fattori disattivata da riga di comando (reset di emergenza)',
        ip: 'cli',
        severity: 'critical',
      });
      store.flush();
      console.log(
        '2FA disattivato con successo. Riavvia ProxPulse e riattivalo subito dalla pagina Sicurezza.',
      );
      return;
    }
    console.error('Uso: reset-2fa.js status | disable');
    process.exit(2);
  } finally {
    services.diagnostics?.stop?.();
  }
}

try {
  main();
} catch (err) {
  console.error(`Errore: ${err.message}`);
  process.exit(1);
}
