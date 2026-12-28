import { test, expect } from './fixtures.js';

test('Radar dischi predittivo, rischio RAID e scheda sostituzione per tecnico', async ({ page }) => {
  await page.goto('/disks');
  await expect(page.getByRole('heading', { level: 1, name: 'Dischi e RAID' })).toBeVisible();

  // Su Milano il pool tank è degradato: il banner di rischio array è subito visibile
  await expect(page.getByRole('region', { name: 'Rischi array RAID' })).toContainText('tank');

  // Nell'ispettore "Disco selezionato" compare il giudizio chiaro e il pulsante Scheda per tecnico
  const inspector = page.getByLabel('Disco selezionato');
  await expect(inspector).toContainText(/Sostituire subito|Da sostituire presto/);
  await expect(
    inspector.getByRole('button', { name: /Copia scheda sostituzione per tecnico/ }),
  ).toBeVisible();
});

test('Cronologia eventi visiva con filtri e sostituzioni disco', async ({ page }) => {
  await page.goto('/alerts');
  await expect(page.getByRole('heading', { level: 2, name: 'Cronologia eventi' })).toBeVisible();
  await expect(page.getByText(/Disco sostituito su nodo pve01/)).toBeVisible();

  const filters = page.getByRole('group', { name: 'Filtra cronologia eventi' });
  await filters.getByRole('button', { name: 'Dischi e RAID' }).click();
  await expect(page.getByText(/Disco sostituito su nodo pve01/)).toBeVisible();
  await filters.getByRole('button', { name: 'Manutenzione' }).click();
  await expect(page.getByText(/sostituzione disco completata/)).toBeVisible();
});

test('Manutenzione rapida di un’intera sede in 1 click', async ({ page }) => {
  await page.goto('/sites/Roma');
  await expect(page.getByRole('heading', { level: 1, name: 'Roma' })).toBeVisible();

  await page.getByRole('button', { name: 'Silenzia sede' }).click();
  await page.getByRole('button', { name: '1 ora' }).click();
  await expect(page.getByText(/Tutta la sede è in manutenzione fino alle/)).toBeVisible();

  await page.getByRole('button', { name: 'Termina manutenzione' }).click();
  await expect(page.getByText(/Tutta la sede è in manutenzione fino alle/)).toHaveCount(0);
});

test('Modalità TV / Wallboard a schermo intero raggiungibile dall’intestazione', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Modalità TV / Wallboard' }).click();
  await expect(page).toHaveURL(/\/wallboard$/);
  await expect(page.getByRole('heading', { level: 1, name: /Modalità TV/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Stato globale' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Stato delle sedi' })).toContainText('Milano');

  // Toggle audio e uscita tornano alla panoramica
  const audio = page.getByRole('button', { name: /avviso sonoro/i });
  await audio.click();
  await expect(audio).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', { name: 'Esci' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Panoramica' })).toBeVisible();
});
