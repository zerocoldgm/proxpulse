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
  await sites.getByRole('button', { name: /^Con problemi \(\d+\)$/ }).click();
  await expect(sites.getByText('PVE laboratorio')).toHaveCount(0);
  await expect(sites.getByText('Cluster produzione')).toBeVisible();
  await sites.getByRole('button', { name: 'Tutti (5)' }).click();
  await expect(sites.getByText('PVE laboratorio')).toBeVisible();
});

test('barra laterale con le sedi e i loro server', async ({ page }) => {
  const nav = sidebarSites(page);
  for (const site of ['Milano', 'Napoli', 'Roma'])
    await expect(nav.getByRole('group', { name: site })).toBeVisible();
  await expect(nav.getByRole('group', { name: 'Milano' }).getByRole('link')).toHaveCount(2);
  await nav
    .getByRole('group', { name: 'Roma' })
    .getByRole('link', { name: /PVE laboratorio/ })
    .click();
  await expect(page).toHaveURL(/\/servers\//);
  await expect(page.getByRole('main')).toContainText('Roma');
  await expect(page.getByRole('main')).toContainText('PVE laboratorio');
});

test('pagina Dischi e RAID indica la sede di ogni disco', async ({ page }) => {
  await page.getByRole('link', { name: 'Dischi e RAID' }).click();
  await expect(page.getByRole('main').getByText('Milano · Cluster produzione').first()).toBeVisible();
});
