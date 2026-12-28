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

  await card(page, 'Torino').getByRole('button', { name: 'Rinomina' }).click();
  const renameDialog = page.getByRole('dialog', { name: 'Rinomina sede' });
  await renameDialog.getByLabel('Nuovo nome della sede').fill('Torino Centro');
  await renameDialog.getByRole('button', { name: 'Salva nome' }).click();
  await expect(card(page, 'Torino Centro').getByText('PVE magazzino')).toBeVisible();
  await expect(sidebarSites(page).getByRole('group', { name: 'Torino Centro' })).toBeVisible();

  await card(page, 'Torino Centro')
    .getByRole('button', { name: /Elimina/ })
    .click();
  const removeDialog = page.getByRole('dialog', { name: 'Rimuovi server' });
  await removeDialog.getByRole('button', { name: 'Elimina server' }).click();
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

test('comando unico di sede: genera --site-token e permette di disattivarlo', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('main').getByRole('button', { name: 'Nuova sede' }).click();

  const dialog = page.getByRole('dialog', { name: 'Collega i server di una sede' });
  // Passo 1 mostra solo il nome sede (senza profilo agent Essenziale/Completo)
  await expect(dialog.getByRole('button', { name: /Essenziale/ })).toHaveCount(0);
  await dialog.getByLabel('Sede').fill('Bologna');
  await dialog.getByRole('button', { name: /Genera comando per Bologna/ }).click();

  await expect(dialog.getByText(/curl -fsSL .* --site-token pps_[a-f0-9]{40} .*--all-nodes/)).toBeVisible();

  page.once('dialog', (d) => d.accept());
  await dialog.getByRole('button', { name: 'Disattiva comando' }).click();
  await expect(dialog.getByRole('status')).toContainText(
    'Comando di registrazione disattivato per "Bologna"',
  );
  await dialog.getByRole('button', { name: 'Fatto' }).click();
});

test('pulsante rapido "+ Aggiungi" in alto apre il wizard guidato sede/server', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('banner').getByRole('button', { name: 'Aggiungi' }).click();
  const choose = page.getByRole('dialog', { name: 'Aggiungi a ProxPulse' });
  await expect(choose.getByRole('button', { name: /Nuova sede/ })).toBeVisible();
  await expect(choose.getByRole('button', { name: /Singolo server/ })).toBeVisible();
  await choose.getByRole('button', { name: /Nuova sede/ }).click();
  await expect(page.getByRole('dialog', { name: 'Collega i server di una sede' })).toBeVisible();
});
