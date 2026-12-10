import { test, expect, card, sidebarSites } from './fixtures.js';

test('nuova sede: aggiunta, comando dell’agent, rinomina ed eliminazione', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('main').getByRole('button', { name: 'Aggiungi server' }).click();

  const form = page.getByRole('dialog', { name: 'Aggiungi un server' });
  await form.getByLabel('Sede').fill('Torino');
  await form.getByLabel('Nome del server').fill('PVE magazzino');
  await form.getByRole('button', { name: 'Crea e mostra il comando' }).click();

  // subito il comando da incollare sui nodi, con il nome completo del server
  const modal = page.getByRole('dialog', { name: 'Collega il server' });
  await expect(modal.getByText('Torino · PVE magazzino')).toBeVisible();
  await modal.getByRole('button', { name: 'Chiudi' }).click();

  await expect(card(page, 'Torino').getByText('PVE magazzino')).toBeVisible();
  await expect(sidebarSites(page).getByRole('group', { name: 'Torino' })).toBeVisible();

  page.once('dialog', (d) => d.accept('Torino Centro'));
  await card(page, 'Torino').getByRole('button', { name: 'Rinomina' }).click();
  await expect(card(page, 'Torino Centro').getByText('PVE magazzino')).toBeVisible();
  await expect(sidebarSites(page).getByRole('group', { name: 'Torino Centro' })).toBeVisible();

  page.once('dialog', (d) => d.accept());
  await card(page, 'Torino Centro').getByRole('button', { name: 'Elimina' }).click();
  await expect(card(page, 'Torino Centro')).toHaveCount(0);
  await expect(sidebarSites(page).getByRole('group', { name: 'Torino Centro' })).toHaveCount(0);
});

test('"+ Server" in una sede apre il form con la sede già scelta', async ({ page }) => {
  await page.goto('/settings');
  await card(page, 'Roma').getByRole('button', { name: 'Server', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Aggiungi un server' });
  await expect(form.getByLabel('Sede')).toHaveValue('Roma');
  const options = await form.locator('datalist option').evaluateAll((o) => o.map((e) => e.value));
  expect(options).toEqual(expect.arrayContaining(['Milano', 'Napoli', 'Roma']));
});
