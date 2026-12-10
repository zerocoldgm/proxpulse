import { test, expect, card } from './fixtures.js';

/** Riga della tabella che contiene il nodo. */
const node = (site, name) => site.getByRole('row').filter({ hasText: name });

test('agent: stato e versione di ogni nodo, con il modo per sistemarli', async ({ page }) => {
  await page.goto('/agents');
  await expect(page.getByRole('main')).toContainText('1 da aggiornare · 1 non risponde · 1 senza agent');

  // cluster con un nodo spento e senza agent: non c'è nulla da lanciare
  const milano = card(page, 'Milano');
  await expect(node(milano, 'pve02')).toContainText('Aggiornato');
  await expect(node(milano, 'pve03')).toContainText('Non installato');
  await expect(node(milano, 'pve03')).toContainText('nodo spento');
  await expect(milano.getByText('proxpulse-agent update')).toHaveCount(0);

  // sede senza connessione: l'agent c'è ma non invia
  await expect(node(card(page, 'Napoli'), 'pve-napoli')).toContainText('Non risponde');

  // agent rimasto indietro: versione installata e versione disponibile
  const roma = card(page, 'Roma');
  await expect(node(roma, 'pve-roma')).toContainText('Da aggiornare');
  await expect(node(roma, 'pve-roma')).toContainText(/\d+ → \d+/);
  await expect(node(roma, 'pbs-roma')).toContainText('Aggiornato');

  // il comando completo si apre da qui e, per un Proxmox VE, raggiunge tutto il cluster
  await roma.getByRole('button', { name: 'Comando agent di PVE laboratorio' }).click();
  const dialog = page.getByRole('dialog', { name: 'Collega il server' });
  await expect(dialog.getByText(/curl -fsSL .* --token ppa_\w+ --all-nodes/)).toBeVisible();
  await expect(dialog.getByText('pve-roma')).toBeVisible();
  await expect(dialog.getByText(/agent versione \d+ \(da aggiornare alla \d+\)/)).toBeVisible();
  await dialog.getByLabel('Installa su tutti i nodi del cluster').uncheck();
  await expect(dialog.getByText(/--all-nodes/)).toHaveCount(0);
  await expect(dialog.getByText('Incolla questo comando nella shell di ogni nodo (come root)')).toBeVisible();
});

test('un Backup Server non fa parte di un cluster: il suo comando installa solo lì', async ({ page }) => {
  await page.goto('/agents');
  await card(page, 'Roma').getByRole('button', { name: 'Comando agent di Backup' }).click();
  const dialog = page.getByRole('dialog', { name: 'Collega il server' });
  await expect(dialog.getByText(/curl -fsSL .* --token ppa_\w+/)).toBeVisible();
  await expect(dialog.getByText(/--all-nodes/)).toHaveCount(0);
  await expect(dialog.getByLabel('Installa su tutti i nodi del cluster')).toHaveCount(0);
});
