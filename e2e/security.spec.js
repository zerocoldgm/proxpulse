import { test, expect, card } from './fixtures.js';

// I test arrivano tutti da 127.0.0.1: limitare il pannello a quell'indirizzo non disturba gli altri.
const MINE = '127.0.0.1';

test('indirizzi ammessi: si aggiunge il proprio con etichetta e non ci si può chiudere fuori', async ({
  page,
}) => {
  await page.goto('/security');
  const access = card(page, 'Indirizzi ammessi');
  const list = access.getByRole('list', { name: 'Indirizzi ammessi' });
  await expect(access.getByText('Nessun limite')).toBeVisible();
  await expect(access.getByRole('button', { name: 'Salva' })).toBeDisabled();

  await access.getByRole('button', { name: 'Aggiungi il mio indirizzo' }).click();
  await expect(list.getByRole('listitem')).toContainText([MINE]);
  await expect(list.getByRole('listitem')).toContainText(['Ufficio']);
  await access.getByLabel('Password di accesso').fill('demo');
  await access.getByRole('button', { name: 'Salva' }).click();
  await expect(access.getByText('Limite attivo')).toBeVisible();
  await expect(access.getByRole('status')).toContainText('risponde solo a questi indirizzi');

  // un elenco senza il proprio indirizzo viene rifiutato e resta tutto com'era
  await access.getByLabel('Altro indirizzo o rete').fill('198.51.100.0/24');
  await access.getByRole('button', { name: 'Aggiungi', exact: true }).click();
  await access.getByRole('button', { name: `Rimuovi ${MINE}` }).click();
  await access.getByLabel('Password di accesso').fill('demo');
  await access.getByRole('button', { name: 'Salva' }).click();
  await expect(access.getByRole('alert')).toContainText('Così resteresti fuori');
  await page.reload();
  await expect(list.getByRole('listitem')).toHaveText([new RegExp(MINE)]);

  // elenco vuoto = di nuovo nessun limite
  await access.getByRole('button', { name: `Rimuovi ${MINE}` }).click();
  await access.getByLabel('Password di accesso').fill('demo');
  await access.getByRole('button', { name: 'Salva' }).click();
  await expect(access.getByText('Nessun limite')).toBeVisible();
});

test('accesso mobile 4G (QR + link), 2FA Authenticator e dispositivi connessi', async ({ page }) => {
  await page.goto('/security');

  // Link di sblocco mobile con QR code SVG offline
  const mobile = card(page, 'Accesso Mobile / 4G');
  await expect(mobile.getByText('Non attivo')).toBeVisible();
  await mobile.getByLabel('Password di accesso').fill('demo');
  await mobile.getByRole('button', { name: 'Crea il link' }).click();
  await expect(mobile.getByText(/\/sblocco\/[\w-]{43}/)).toBeVisible();
  await expect(mobile.getByRole('img', { name: 'QR code accesso mobile 4G' })).toBeVisible();
  await expect(mobile.getByText(/Attivo dal/)).toBeVisible();

  await page.reload();
  await expect(mobile.getByText(/Attivo dal/)).toBeVisible();
  await expect(mobile.getByText(/\/sblocco\//)).toHaveCount(0);
  await mobile.getByRole('button', { name: 'Disattiva' }).click();
  await expect(mobile.getByText('Non attivo')).toBeVisible();

  // Setup 2FA mostra il QR code offline per Authenticator
  const twoFa = card(page, 'Autenticazione a 2 fattori (2FA)');
  await expect(twoFa.getByText('Non attivo')).toBeVisible();
  await twoFa.getByLabel('Password di accesso').fill('demo');
  await twoFa.getByRole('button', { name: 'Configura 2FA' }).click();
  await expect(twoFa.getByRole('img', { name: 'QR code configurazione 2FA Authenticator' })).toBeVisible();
  await twoFa.getByRole('button', { name: 'Annulla' }).click();

  // Dispositivi connessi mostra almeno la sessione corrente
  const sessions = card(page, 'Dispositivi connessi');
  await expect(sessions.getByText('Questo dispositivo')).toBeVisible();
});
