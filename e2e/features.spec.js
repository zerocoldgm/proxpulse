import { test, expect } from './fixtures.js';

test('Radar dischi predittivo, rischio RAID e scheda sostituzione per tecnico', async ({ page }) => {
  await page.goto('/disks');
  await expect(page.getByRole('heading', { level: 1, name: 'Dischi e RAID' })).toBeVisible();

  // Su Milano il pool tank è degradato: il banner di rischio array è subito visibile
  await expect(page.getByRole('region', { name: 'Rischi array RAID' })).toContainText('tank');

  // Nell'ispettore "Disco selezionato" compare il verdetto chiaro, mini-guida 1-2-3 e Scheda per tecnico
  const inspector = page.getByLabel('Disco selezionato');
  await expect(inspector).toContainText('Stato di questo disco');
  await expect(inspector).toContainText(/Sostituire subito|Da sostituire presto/);
  await expect(inspector).toContainText('Cosa fare adesso');
  await expect(
    inspector.getByRole('button', { name: /Copia scheda sostituzione per tecnico/ }),
  ).toBeVisible();
});

test('Certificati TLS visuali con stepper interattivo e Gestione Notifiche con preset e fascia notturna', async ({
  page,
}) => {
  await page.goto('/certs');
  await expect(page.getByRole('heading', { level: 1, name: 'Certificati TLS' })).toBeVisible();
  await expect(page.getByText('Progresso: 0/').first()).toBeVisible();
  await page.getByRole('button', { name: 'Segna passo 1 come fatto' }).first().click();
  await expect(page.getByText('Progresso: 1/').first()).toBeVisible();

  await page.goto('/notifications');
  await expect(page.getByRole('heading', { level: 1, name: 'Notifiche' })).toBeVisible();
  // Preset SMTP 1-clic compila automaticamente Gmail
  await page.getByRole('button', { name: 'Gmail', exact: true }).click();
  await expect(page.getByLabel('Server SMTP')).toHaveValue('smtp.gmail.com');
  // Attivazione fascia silenziosa notturna mostra gli orari
  await page.getByRole('checkbox', { name: 'Spenta' }).click();
  await expect(page.getByLabel('Dalle (ora inizio)')).toBeVisible();
  await expect(page.getByText('Anteprima messaggio sul telefono')).toBeVisible();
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

test('Agent Zero-Impatto, Salute VPS, Audit Log, SLA 30g e Manutenzione ricorrente', async ({ page }) => {
  await page.goto('/agents');
  await expect(page.getByText(/Zero-Impatto · \d+ ms/).first()).toBeVisible();

  await page.goto('/updates');
  await expect(page.getByText('Salute della VPS centrale (ProxPulse)')).toBeVisible();

  await page.goto('/security');
  await expect(page.getByRole('heading', { level: 2, name: /Registro eventi di sicurezza/ })).toBeVisible();
  await expect(page.getByText(/Firma crittografica Ed25519 attivata/)).toBeVisible();

  // SLA 30 giorni nel dettaglio server (scheda Andamento & Eventi)
  await page.goto('/sites/Milano');
  await page
    .getByRole('link', { name: /Cluster produzione/ })
    .first()
    .click();
  await expect(page.getByText(/SLA 30g: \d+\.\d+%/)).toBeVisible();
  await page.getByRole('button', { name: /Andamento & Eventi/ }).click();
  await expect(page.getByRole('heading', { level: 2, name: /Affidabilità e Uptime/ })).toBeVisible();

  // Riepilogo settimanale + creazione e rimozione di una finestra di manutenzione ricorrente
  await page.goto('/notifications');
  await expect(
    page.getByRole('heading', { level: 2, name: 'Riepilogo settimanale automatico' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 2, name: 'Finestre di manutenzione ricorrenti' }),
  ).toBeVisible();
  await page.getByLabel('Descrizione').fill('Finestra test E2E');
  await page.getByRole('button', { name: 'Aggiungi finestra' }).click();
  await expect(page.getByText('Finestra test E2E')).toBeVisible();
  await page.getByRole('button', { name: 'Elimina finestra Finestra test E2E' }).click();
  await expect(page.getByText('Finestra test E2E')).toHaveCount(0);

  // Server offline (Napoli) in Panoramica deve avere barra rossa (mai verde!)
  await page.goto('/');
  const napoliCard = page.locator('article').filter({ hasText: 'Napoli' }).first();
  await expect(napoliCard).toContainText('Offline · nessun segnale');
  await expect(napoliCard.locator('li span.bg-crit').first()).toBeVisible();
  await expect(napoliCard.locator('li span.bg-ok')).toHaveCount(0);
});
