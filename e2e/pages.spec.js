import { test, expect, sidebarSites } from './fixtures.js';

// Ogni pagina si apre con i suoi dati, senza errori nel browser né risposte 5xx dell'API.
for (const [path, heading] of [
  ['/alerts', 'Avvisi'],
  ['/disks', 'Dischi'],
  ['/guests', 'VM e Container'],
  ['/certs', 'Certificati TLS'],
  ['/simulator', 'Simulatore & Resilienza'],
  ['/settings', 'Sedi e server'],
  ['/agents', 'Agent'],
  ['/updates', 'Aggiornamenti'],
  ['/notifications', 'Notifiche'],
  ['/backup', 'Backup e migrazione'],
  ['/security', 'Sicurezza'],
  ['/wallboard', 'Modalità TV'],
]) {
  test(`la pagina ${path} si carica`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.getByText('Caricamento…')).toHaveCount(0);
  });
}

test("passando da un server all'altro si vedono i dati del nuovo", async ({ page }) => {
  await page.goto('/');
  const links = sidebarSites(page).getByRole('link');
  const title = page.getByRole('heading', { level: 1 });
  await links.nth(0).click();
  await expect(title).not.toHaveText('Panoramica');
  await expect(links.nth(0)).toContainText(await title.innerText());
  const first = await title.innerText();
  await links.nth(1).click();
  await expect(title).not.toHaveText(first);
  await expect(links.nth(1)).toContainText(await title.innerText());
});
