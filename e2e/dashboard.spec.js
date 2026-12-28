import { test, expect, card, sidebarSites } from './fixtures.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Panoramica' })).toBeVisible();
});

test('riepilogo dei soli server con problemi, raggruppati per sede', async ({ page }) => {
  const summary = card(page, 'Sedi con problemi');
  await expect(summary).toContainText('2 sedi su 3');
  await expect(summary.getByText('Napoli', { exact: true })).toBeVisible();
  await expect(summary.getByText('Milano', { exact: true })).toBeVisible();
  // Roma funziona: non compare tra i problemi
  await expect(summary.getByText('Roma', { exact: true })).toHaveCount(0);
  await expect(summary.getByText(/Server offline: nessun dato/)).toBeVisible();
  await expect(summary.getByText(/e altri \d+ problemi/).first()).toBeVisible();
});

test('il filtro "Con problemi" nasconde i server che funzionano', async ({ page }) => {
  const sites = card(page, 'Sedi');
  await expect(sites.getByText('PVE laboratorio')).toBeVisible();
  await page.getByRole('button', { name: /^Con problemi \(\d+\)$/ }).click();
  await expect(sites.getByText('PVE laboratorio')).toHaveCount(0);
  await expect(sites.getByText('Cluster produzione')).toBeVisible();
  await page.getByRole('button', { name: 'Tutti (5)' }).click();
  await expect(sites.getByText('PVE laboratorio')).toBeVisible();
});

test('barra laterale con le sedi visuali richiudibili e i loro server', async ({ page }) => {
  const nav = sidebarSites(page);
  for (const site of ['Milano', 'Napoli', 'Roma'])
    await expect(nav.getByRole('group', { name: site })).toBeVisible();

  // Di default le sedi sono compatte (solo la scheda visuale della sede con i mini LED)
  await expect(nav.getByRole('group', { name: 'Milano' }).getByRole('link')).toHaveCount(1);

  // Espandendo una sede compaiono i suoi server (1 link sede + 2 link server)
  await nav.getByRole('button', { name: 'Mostra server di Milano' }).click();
  await expect(nav.getByRole('group', { name: 'Milano' }).getByRole('link')).toHaveCount(3);

  // Clic sulla sede apre il cockpit visuale dedicato (/sites/Milano)
  await nav
    .getByRole('group', { name: 'Milano' })
    .getByRole('link', { name: /Milano/ })
    .click();
  await expect(page).toHaveURL(/\/sites\/Milano$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Milano' })).toBeVisible();
  await expect(page.getByRole('region', { name: "Topologia dell'infrastruttura" })).toBeVisible();

  // Espande Roma e apre il server PVE laboratorio
  await nav.getByRole('button', { name: 'Mostra server di Roma' }).click();
  await nav
    .getByRole('group', { name: 'Roma' })
    .getByRole('link', { name: /PVE laboratorio/ })
    .click();
  await expect(page).toHaveURL(/\/servers\//);
  await expect(page.getByRole('main')).toContainText('Roma');
  await expect(page.getByRole('main')).toContainText('PVE laboratorio');
  // Anche sul singolo server Bay dischi è subito visibile a colpo d'occhio
  await expect(page.getByRole('complementary', { name: 'Disco selezionato' })).toBeVisible();
});

test('pagina Dischi e RAID indica la sede di ogni disco', async ({ page }) => {
  await page.getByRole('link', { name: 'Dischi e RAID' }).click();
  await expect(page.getByRole('main').getByText('Milano · Cluster produzione').first()).toBeVisible();
});

test('mappe topologiche interattive, bay dischi e cambio tema chiaro/scuro', async ({ page }) => {
  // Passa al tab Topologia Live con flussi animati
  await page.getByRole('button', { name: 'Topologia Live' }).click();
  await expect(page.getByRole('region', { name: "Topologia dell'infrastruttura" })).toBeVisible();
  const flowBtn = page.getByRole('button', { name: 'Flussi' });
  await expect(flowBtn).toHaveAttribute('aria-pressed', 'true');
  expect(await page.locator('.topo-canvas animateMotion').count()).toBeGreaterThan(0);
  await flowBtn.click();
  await expect(flowBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.topo-canvas animateMotion')).toHaveCount(0);
  await flowBtn.click();
  await expect(flowBtn).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.topo-canvas button', { hasText: 'Cluster produzione' }).first().click();
  await expect(page.getByRole('link', { name: 'Apri server' })).toBeVisible();

  // Dischi e RAID apre direttamente sulla vista visuale Bay dischi
  await page.getByRole('link', { name: 'Dischi e RAID' }).click();
  await expect(page.getByRole('complementary', { name: 'Disco selezionato' })).toBeVisible();
  await expect(page.getByText('Drive Bay Frontale').first()).toBeVisible();

  // Passaggio rapido a Mappa RAID e Tabella
  await page.getByRole('button', { name: 'Mappa RAID' }).click();
  await expect(page.getByRole('region', { name: 'Topologia Storage, RAID e Dischi' })).toBeVisible();
  await page.getByRole('button', { name: 'Tabella' }).click();
  await expect(card(page, 'Pool RAID (ZFS)')).toBeVisible();

  // Cambio tema Chiaro / Scuro con salvataggio in html.light / html.dark
  await page.getByRole('button', { name: 'Attiva tema chiaro' }).click();
  await expect(page.locator('html')).toHaveClass(/light/);
  await page.getByRole('button', { name: 'Attiva tema scuro' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
});

test('Mappa Italia Live, Command Palette Ctrl+K, Report PDF e Wallboard NOC Regia', async ({ page }) => {
  // Passa alla Mappa Geografica Live d'Italia
  await page.getByRole('button', { name: 'Mappa Italia' }).click();
  await expect(page.getByRole('region', { name: 'Mappa geografica delle sedi' })).toBeVisible();
  await expect(page.getByText('PROXPULSE NOC')).toBeVisible();

  // Command Palette Ctrl+K trova subito un disco per seriale
  await page.getByRole('button', { name: 'Ricerca rapida (Ctrl+K)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ricerca rapida e comandi' });
  await expect(dialog).toBeVisible();
  await dialog.getByPlaceholder(/Cerca sede/).fill('ZR5A1B2D');
  await expect(dialog).toContainText('/dev/sdb');
  await page.keyboard.press('Escape');

  // Anteprima Report Salute PDF
  await page.getByRole('button', { name: 'Report PDF' }).click();
  const report = page.getByRole('dialog', { name: 'Report Salute Infrastruttura' });
  await expect(report).toBeVisible();
  await expect(report).toContainText('Indice Salute');
  await page.keyboard.press('Escape');

  // Pulsante ben visibile Modalità TV nella barra in alto -> Regia 4 scene
  await page.getByRole('link', { name: 'Apri Modalità TV / Wallboard' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Modalità TV/ })).toBeVisible();
  await page.getByRole('button', { name: /Mappa Italia/ }).click();
  await expect(page.getByRole('region', { name: 'Mappa geografica delle sedi' })).toBeVisible();
});
