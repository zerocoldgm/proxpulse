import { test, expect, card } from './fixtures.js';

// I test arrivano tutti da 127.0.0.1: limitare il pannello a quell'indirizzo non disturba gli altri.
const MINE = '127.0.0.1';

test('indirizzi ammessi: si aggiunge il proprio dal pannello e non ci si può chiudere fuori', async ({
  page,
}) => {
  await page.goto('/security');
  const access = card(page, 'Indirizzi ammessi');
  const list = access.getByRole('list', { name: 'Indirizzi ammessi' });
  await expect(access.getByText('Nessun limite')).toBeVisible();
  await expect(access.getByRole('button', { name: 'Salva' })).toBeDisabled();

  await access.getByRole('button', { name: 'Aggiungi il mio indirizzo' }).click();
  await expect(list.getByRole('listitem')).toContainText([MINE]);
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

test('link di emergenza: si crea, si vede una volta sola e si può disattivare', async ({ page }) => {
  await page.goto('/security');
  const recovery = card(page, 'Link di emergenza');
  await expect(recovery.getByText('Non attivo')).toBeVisible();

  await recovery.getByLabel('Password di accesso').fill('demo');
  await recovery.getByRole('button', { name: 'Crea il link' }).click();
  await expect(recovery.getByText(/\/sblocco\/[\w-]{43}/)).toBeVisible();
  await expect(recovery.getByText(/Attivo dal/)).toBeVisible();

  await page.reload();
  await expect(recovery.getByText(/Attivo dal/)).toBeVisible();
  await expect(recovery.getByText(/\/sblocco\//)).toHaveCount(0);

  await recovery.getByRole('button', { name: 'Disattiva' }).click();
  await expect(recovery.getByText('Non attivo')).toBeVisible();
});
