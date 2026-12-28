import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  await expect(
    dialog.getByText(/curl -fsSL .* --token ppa_\w+ --update-key AAAAC3\S+ --all-nodes/),
  ).toBeVisible();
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

test('aggiornamento dal pannello: si chiede per i nodi che accettano la chiave impostata', async ({
  page,
}) => {
  await page.goto('/agents');
  await expect(card(page, 'Aggiornamento dal pannello').getByText(/Versione \d+ firmata/)).toBeVisible();
  const roma = card(page, 'Roma');
  await expect(node(roma, 'pve-roma')).toContainText('Attivo');
  await expect(node(roma, 'pbs-roma')).toContainText('Non attivo');
  // dove non c'è nulla da aggiornare il pulsante non compare
  await expect(card(page, 'Milano').getByRole('button', { name: /^Aggiorna gli agent/ })).toHaveCount(0);

  await expect(page.getByRole('button', { name: 'Aggiorna tutti (1)' })).toBeVisible();
  await roma.getByRole('button', { name: 'Aggiorna gli agent di PVE laboratorio' }).click();
  await expect(page.getByRole('main').getByRole('status').first()).toContainText(
    'Aggiornamento richiesto per "PVE laboratorio"',
  );
  await expect(
    roma.getByText('Aggiornamento richiesto: i nodi lo installano al prossimo invio'),
  ).toBeVisible();
  await expect(roma.getByRole('button', { name: /^Aggiorna gli agent/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Aggiorna tutti/ })).toHaveCount(0);
});

test('sezioni separate: Agent per i nodi Proxmox e Aggiornamenti per la VPS', async ({ page }) => {
  await page.goto('/agents');
  await expect(page.getByText('proxpulse-agent status', { exact: true })).toBeVisible();
  await expect(page.getByText('proxpulse-agent rollback', { exact: true })).toBeVisible();
  await expect(page.getByText('proxpulse-update', { exact: true })).toHaveCount(0);

  await page.goto('/updates');
  await expect(page.getByRole('heading', { level: 1, name: 'Aggiornamenti' })).toBeVisible();
  await expect(page.getByText('proxpulse-update', { exact: true })).toBeVisible();
  await expect(page.getByText('proxpulse-update --check', { exact: true })).toBeVisible();
  await expect(page.getByText('proxpulse-update --rollback', { exact: true })).toBeVisible();
  await expect(card(page, 'Checklist pre-aggiornamento')).toBeVisible();
  await expect(card(page, 'Cronologia versioni sulla VPS')).toBeVisible();

  await page.getByLabel(/release specifica/i).fill('v1.2.0');
  await expect(page.getByText('proxpulse-update v1.2.0', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Controlla aggiornamenti' }).click();
  await expect(page.getByText('Aggiornato all’ultima versione')).toBeVisible();
});

test('chiave di firma: si sostituisce con la password, la firma va rifatta e viene controllata', async ({
  page,
  request,
}) => {
  // chiave e firma create con ssh-keygen, come sul computer di chi amministra ProxPulse
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-e2e-firma-'));
  const key = path.join(dir, 'proxpulse-firma');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'proxpulse-firma', '-f', key]);
  const script = path.join(dir, 'proxpulse-agent.sh');
  fs.writeFileSync(script, await (await request.get('/agent/proxpulse-agent.sh')).body());
  execFileSync('ssh-keygen', ['-Y', 'sign', '-n', 'proxpulse-agent', '-f', key, script], { stdio: 'ignore' });
  const signature = fs.readFileSync(`${script}.sig`, 'utf8');
  // firma vera, della stessa chiave, ma di un altro file
  const other = path.join(dir, 'altro.sh');
  fs.writeFileSync(other, '#!/bin/bash\necho altro\n');
  execFileSync('ssh-keygen', ['-Y', 'sign', '-n', 'proxpulse-agent', '-f', key, other], { stdio: 'ignore' });
  const wrong = fs.readFileSync(`${other}.sig`, 'utf8');
  const fingerprint = execFileSync('ssh-keygen', ['-lf', `${key}.pub`], { encoding: 'utf8' }).split(' ')[1];

  await page.goto('/agents');
  const signing = card(page, 'Aggiornamento dal pannello');
  await signing.getByRole('button', { name: 'Cambia o rimuovi' }).click();
  await signing.getByLabel('Chiave pubblica di firma').fill('ssh-rsa AAAAB3Nza');
  await signing.getByLabel('Password di accesso').fill('demo');
  await signing.getByRole('button', { name: 'Sostituisci la chiave' }).click();
  await expect(signing.getByRole('alert')).toContainText('Chiave non riconosciuta');

  await signing.getByLabel('Chiave pubblica di firma').fill(fs.readFileSync(`${key}.pub`, 'utf8'));
  await signing.getByRole('button', { name: 'Sostituisci la chiave' }).click();
  await expect(signing.getByText(/Versione \d+ da firmare/)).toBeVisible();
  await expect(signing.getByText(fingerprint)).toBeVisible();
  expect((await request.get('/agent/proxpulse-agent.sh.sig')).status()).toBe(404);
  // i nodi della demo accettano ancora la chiave di prima: non si possono aggiornare da qui
  await expect(node(card(page, 'Roma'), 'pve-roma')).toContainText('Altra chiave');
  await expect(page.getByRole('button', { name: /^Aggiorna gli agent/ })).toHaveCount(0);

  // i comandi da lanciare sul proprio computer, per Windows e per Mac/Linux
  await expect(signing.getByText(/^curl\.exe -fsSLo .*raw\.githubusercontent\.com/)).toBeVisible();
  await signing.getByRole('button', { name: 'Mac / Linux' }).click();
  await expect(signing.getByText(/^curl -fsSLo .*raw\.githubusercontent\.com/)).toBeVisible();

  // una firma che non corrisponde viene rifiutata, quella vera (incollata con gli a capo di Windows) no
  await signing.getByLabel('Firma').fill(wrong);
  await signing.getByRole('button', { name: 'Carica la firma' }).click();
  await expect(signing.getByRole('alert')).toContainText('La firma non corrisponde');
  await signing.getByLabel('Firma').fill(signature.replace(/\n/g, '\r\n'));
  await signing.getByRole('button', { name: 'Carica la firma' }).click();
  await expect(signing.getByText(/Versione \d+ firmata/)).toBeVisible();
  expect(await (await request.get('/agent/proxpulse-agent.sh.sig')).text()).toBe(signature);

  // senza chiave l'aggiornamento dal pannello è spento e il comando non lo attiva
  await signing.getByRole('button', { name: 'Cambia o rimuovi' }).click();
  await signing.getByLabel('Password di accesso').fill('demo');
  await signing.getByRole('button', { name: 'Rimuovi la chiave' }).click();
  await expect(signing.getByText('Non attivo', { exact: true })).toBeVisible();
  await expect(signing.getByText(/^ssh-keygen -t ed25519/)).toBeVisible();
  await card(page, 'Roma').getByRole('button', { name: 'Comando agent di PVE laboratorio' }).click();
  const dialog = page.getByRole('dialog', { name: 'Collega il server' });
  await expect(dialog.getByText(/curl -fsSL .* --token ppa_\w+ --all-nodes/)).toBeVisible();
  await expect(dialog.getByText(/--update-key/)).toHaveCount(0);
  await expect(dialog.getByText('imposta prima una chiave di firma')).toBeVisible();
  fs.rmSync(dir, { recursive: true, force: true });
});
