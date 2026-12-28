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
  await page.getByRole('button', { name: /Storage, Backup & TLS/ }).click();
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
  await page.getByRole('button', { name: /Andamento & Eventi/ }).click();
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
  await page.getByRole('button', { name: /Apri guida rinnovo/ }).click();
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

test('Pronto Soccorso 1-2-3 sui problemi e Simulatore guasti + ECG + Scudo 3-2-1', async ({ page }) => {
  // Cliccando Guida 1-2-3 su un problema reale si apre la checklist spuntabile
  const issues = card(page, 'Problemi rilevati');
  await issues.getByRole('button', { name: 'Guida 1-2-3' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('0/');
  await dialog.getByRole('button', { name: 'Segna passo 1 come completato' }).click();
  await expect(dialog).toContainText('1/');
  await page.keyboard.press('Escape');

  // Pagina Simulatore guasti, ECG Live e Scudo Backup 3-2-1
  await page.getByRole('link', { name: 'Simulatore' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Simulatore & Resilienza' })).toBeVisible();
  await page.getByRole('button', { name: 'Simula' }).first().click();
  await expect(page.getByRole('region', { name: 'Verdetto della simulazione' })).toContainText(
    /PERDITA DI QUORUM|PERDITA DATI/,
  );

  await page.getByRole('button', { name: 'ECG Live' }).click();
  await expect(page.getByRole('region', { name: 'ProxPulse ECG Live' })).toContainText('FLATLINE');

  await page.getByRole('button', { name: 'Scudo 3-2-1' }).click();
  await expect(page.getByRole('main')).toContainText("Regola d'oro 3-2-1");
});

test('Proxmox Fleet Pack: link rapidi, Passaporto DMI/Bond, inventario VM/CT, Aggiornamenti nodi e PBS Deep-Dive', async ({
  page,
}) => {
  // Link rapidi GUI / iDRAC e note operative sul server
  await expect(page.getByRole('link', { name: 'Apri GUI', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'iDRAC / iLO', exact: true })).toBeVisible();
  await expect(page.getByText(/Rack A2/)).toBeVisible();

  // Passaporto Hardware DMI e stato Rete/Bond/NTP nella vista Hardware Rack
  await page.getByRole('button', { name: 'Hardware Rack' }).click();
  const arch1 = page.getByRole('region', { name: 'Architettura interna pve01' });
  await expect(arch1).toContainText('PowerEdge R750');
  await expect(arch1).toContainText('7X9K2M3');
  await expect(arch1).toContainText('Rete Fisica, Bond/LACP & Orologio NTP');
  await page.getByRole('button', { name: /pve02/ }).first().click();
  const arch2 = page.getByRole('region', { name: 'Architettura interna pve02' });
  await expect(arch2).toContainText('bond0');
  await expect(arch2).toContainText('1/2 link');

  // Inventario globale VM e Container: Griglia visuale, Drawer ispettore, Mappa Nodi e Tabella
  await page.getByRole('link', { name: 'VM e CT', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'VM e Container' })).toBeVisible();
  await page.getByPlaceholder(/Cerca VM/).fill('web01');
  await page.getByRole('button', { name: /web01/ }).first().click();
  await expect(page.getByRole('dialog', { name: /web01/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Mappa Nodi' }).click();
  await expect(page.getByRole('region', { name: 'Mappa visuale Nodi e VM' })).toBeVisible();
  await page.getByRole('button', { name: 'Tabella' }).click();
  await expect(page.getByRole('table')).toContainText('web01');

  // Aggiornamenti & Kernel sui nodi Proxmox dentro /updates
  await page.getByRole('button', { name: 'Impostazioni' }).click();
  await page.getByRole('link', { name: 'Aggiornamenti', exact: true }).click();
  await expect(page.getByText('Aggiornamenti & Kernel sui nodi Proxmox')).toBeVisible();
  await expect(page.getByText('Riavvio richiesto').first()).toBeVisible();

  // PBS Deep-Dive: Deduplica, Verify & Garbage Collection su Backup (Milano)
  await sidebarSites(page)
    .getByRole('group', { name: 'Milano' })
    .getByRole('link', { name: /Backup.*PBS/ })
    .click();
  await expect(page.getByText(/Motore PBS · Deduplica/)).toBeVisible();
  await expect(page.getByText('12.6×')).toBeVisible();
});
