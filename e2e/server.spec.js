import { test, expect, card, sidebarSites } from './fixtures.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await sidebarSites(page).getByRole('button', { name: 'Mostra server di Milano' }).click();
  await sidebarSites(page)
    .getByRole('link', { name: /Cluster produzione/ })
    .click();
  await expect(card(page, 'Problemi rilevati')).toBeVisible();
});

test('backup delle VM/CT: escludere e ricontrollare una macchina', async ({ page }) => {
  const backups = card(page, 'Backup delle VM/CT');
  const row = backups.getByRole('row').filter({ hasText: 'web03' });
  await expect(row).toContainText('Nessun job');

  await row.getByRole('button', { name: 'Escludi' }).click();
  await expect(row).toContainText('Escluso');
  await row.getByRole('button', { name: 'Controlla' }).click();
  await expect(row).toContainText('Nessun job');

  await backups.getByRole('button', { name: /Mostra tutte le \d+ VM\/CT/ }).click();
  expect(await backups.getByRole('row').count()).toBeGreaterThan(10);
});

test('grafici di andamento: tooltip, periodo e tabella', async ({ page }) => {
  const trends = card(page, 'Andamento e previsioni');
  const chart = trends.getByRole('img').first();
  await chart.scrollIntoViewIfNeeded();
  await expect(chart).toBeVisible();

  const box = await chart.boundingBox();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
  await expect(trends.getByText(/% · .+ di /).first()).toBeVisible();

  await trends.getByRole('button', { name: '1 anno' }).click();
  await expect(trends.getByRole('button', { name: '1 anno' })).toHaveAttribute('aria-pressed', 'true');

  await trends.getByRole('button', { name: /Tabella/ }).click();
  await expect(trends.getByRole('table').first()).toBeVisible();
});

test('certificati TLS dei nodi: scadenza in evidenza e guida al rinnovo pronta', async ({ page }) => {
  const tls = card(page, 'Certificati TLS dei nodi');
  await expect(tls).toBeVisible();
  await expect(tls).toContainText('pveproxy-ssl.pem');
  await expect(tls).toContainText('pvenode acme cert renew --force && proxpulse-agent test');
  await expect(tls.getByRole('button', { name: /Ho rinnovato/ })).toBeVisible();

  // anche la pagina dedicata Certificati TLS nel menu raccoglie tutti i certificati con guida immediata
  await page.getByRole('link', { name: /Certificati TLS/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Certificati TLS' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('pbs-milano');
  await expect(page.getByRole('main')).toContainText('proxmox-backup-manager cert update --force');
});

test('vista Hardware Rack 2U e Motherboard live con UPS sul server', async ({ page }) => {
  await page.getByRole('button', { name: 'Hardware Rack' }).click();
  await expect(page.getByText(/2U CHASSIS/i)).toBeVisible();
  await expect(page.getByText('Mappa Hardware Interna')).toBeVisible();
  await expect(page.getByText('APC Smart-UPS 1500')).toBeVisible();
});
