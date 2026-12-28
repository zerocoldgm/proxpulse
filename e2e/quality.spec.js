/* global document, window */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test, expect, sidebarSites } from './fixtures.js';

const axeSource = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const PHONE = { width: 390, height: 844 };
const PAGES = [
  '/',
  '/disks',
  '/guests',
  '/certs',
  '/simulator',
  '/alerts',
  '/settings',
  '/agents',
  '/updates',
  '/notifications',
  '/backup',
  '/security',
  '/wallboard',
];

/** Indirizzi di tutte le pagine, comprese tutte le sedi e i server della demo. */
async function allPages(page) {
  await page.goto('/');
  const expandAll = page.getByRole('button', { name: 'Espandi tutte le sedi' });
  if (await expandAll.isVisible().catch(() => false)) await expandAll.click();
  const hrefs = await sidebarSites(page)
    .getByRole('link')
    .evaluateAll((links) => links.map((a) => a.getAttribute('href')));
  return [...PAGES, ...hrefs];
}

async function open(page, path) {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('Caricamento…')).toHaveCount(0);
}

/** Problemi di accessibilità della pagina aperta (regole WCAG 2 A/AA e buone pratiche di axe). */
async function a11yProblems(page) {
  await page.evaluate(axeSource);
  const { violations } = await page.evaluate(() =>
    // @ts-ignore: axe è stato appena caricato nella pagina
    window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'] }),
  );
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

for (const [name, viewport] of [
  ['computer', { width: 1440, height: 900 }],
  ['telefono', PHONE],
]) {
  test(`accessibilità e misure di ogni pagina su ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    for (const path of await allPages(page)) {
      await open(page, path);
      expect(await a11yProblems(page), `accessibilità di ${path}`).toEqual([]);
      // niente esce dallo schermo: la pagina non deve scorrere in orizzontale
      const overflow = await page.evaluate(() => {
        const main = document.querySelector('main');
        return Math.max(
          main.scrollWidth - main.clientWidth,
          document.documentElement.scrollWidth - window.innerWidth,
        );
      });
      expect(overflow, `scorrimento orizzontale di ${path}`).toBeLessThanOrEqual(0);
    }
  });
}

test('panoramica: avviso dei problemi critici e contatore degli avvisi portano alla pagina Avvisi', async ({
  page,
}) => {
  await page.goto('/');
  const banner = page.getByRole('link', { name: /problem[ai] critic[oi] richied/ });
  await expect(banner).toBeVisible();
  const menu = page.getByRole('link', { name: /^Avvisi \d+ problemi aperti$/ });
  await expect(menu).toBeVisible();
  await banner.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Avvisi' })).toBeVisible();
  // la pagina Avvisi elenca gli stessi problemi contati nel menu
  const count = Number((await menu.innerText()).match(/\d+/)[0]);
  await expect(page.getByRole('button', { name: 'Preso in carico' })).toHaveCount(count);
});

test('i riquadri cliccabili della panoramica si usano anche da tastiera', async ({ page }) => {
  await page.goto('/');
  const disks = page.getByRole('main').getByRole('link', { name: /^Dischi/ });
  await disks.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Dischi e RAID' })).toBeVisible();
  await expect(page).toHaveTitle('Dischi e RAID · ProxPulse');
});

test('se ProxPulse smette di rispondere lo schermo lo dice, e si riprende da solo', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Panoramica' })).toBeVisible();
  await page.route('**/api/overview', (route) => route.abort());
  await page.getByRole('button', { name: 'Aggiorna' }).click();
  const banner = page.getByRole('alert').filter({ hasText: 'ProxPulse non risponde' });
  await expect(banner).toContainText('I dati mostrati sono fermi alle');
  // i dati precedenti restano visibili
  await expect(page.getByRole('heading', { level: 1, name: 'Panoramica' })).toBeVisible();
  await page.unroute('**/api/overview');
  await page.getByRole('button', { name: 'Aggiorna' }).click();
  await expect(banner).toHaveCount(0);
});

test("se ProxPulse non risponde all'apertura non compare il login ma un avviso con Riprova", async ({
  page,
}) => {
  await page.route('**/api/me', (route) => route.abort());
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'ProxPulse non risponde' })).toBeVisible();
  await expect(page.getByLabel('Password amministratore')).toHaveCount(0);
  await page.unroute('**/api/me');
  await page.getByRole('button', { name: 'Riprova' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Panoramica' })).toBeVisible();
});

test('le finestre laterali prendono il focus, si chiudono con Esc e lo restituiscono', async ({ page }) => {
  await page.goto('/settings');
  const add = page.getByRole('button', { name: 'Aggiungi server' });
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Aggiungi un server' });
  await expect(dialog).toBeFocused();
  // Tab resta dentro la finestra
  for (let i = 0; i < 25; i++) await page.keyboard.press('Tab');
  expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(add).toBeFocused();
});

test('menu su telefono: si apre, porta alla pagina scelta e si chiude con Esc', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/');
  const toggle = page.getByRole('button', { name: 'Menu' });
  await toggle.click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await menu.getByRole('link', { name: 'Dischi e RAID' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dischi e RAID' })).toBeVisible();
  await expect(menu).toHaveCount(0);
  await toggle.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('server offline collegato con agent: consigli adatti e "Modifica" apre il suo form', async ({
  page,
}) => {
  await page.goto('/');
  await sidebarSites(page).getByRole('button', { name: 'Mostra server di Napoli' }).click();
  await sidebarSites(page)
    .getByRole('link', { name: /Offline.*PVE/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 2, name: 'Nessun dato dalla sede' })).toBeVisible();
  const main = page.getByRole('main');
  await expect(main).toContainText('proxpulse-agent test');
  await expect(main).not.toContainText('token API');
  const name = await page.getByRole('heading', { level: 1 }).innerText();
  await main.getByRole('link', { name: 'Modifica' }).click();
  await expect(page.getByRole('dialog', { name: `Modifica ${name}` })).toBeVisible();
});

test("comando dell'agent: un indirizzo non valido non finisce nel comando da incollare", async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Comando agent' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/curl -fsSL http/)).toBeVisible();
  const address = dialog.getByLabel('Indirizzo di ProxPulse raggiungibile dai nodi');
  await address.fill('https://proxpulse.example.it; rm -rf /');
  await expect(dialog.getByText(/curl -fsSL/)).toHaveCount(0);
  await expect(dialog.getByRole('alert')).toContainText('indirizzo completo e senza spazi');
  await address.fill('https://proxpulse.example.it/');
  await expect(dialog.getByText('--url https://proxpulse.example.it --token')).toBeVisible();
});

test('un server che non esiste più mostra una pagina chiara, un indirizzo sbagliato torna alla panoramica', async ({
  page,
}) => {
  const errors = [];
  page.on('response', (res) => res.status() === 404 && errors.push(res.url()));
  await page.goto('/servers/inesistente');
  await expect(page.getByRole('heading', { level: 1, name: 'Server non disponibile' })).toBeVisible();
  await page.getByRole('link', { name: 'Torna alla panoramica' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Panoramica' })).toBeVisible();
  await page.goto('/pagina-che-non-esiste');
  await expect(page).toHaveURL(/\/$/);
  expect(errors.length).toBeGreaterThan(0);
});

test('accessibilità delle viste Mappa, Bay dischi e tema chiaro', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Panoramica' })).toBeVisible();
  expect(await a11yProblems(page), 'sedi panoramica dark').toEqual([]);
  await page.getByRole('button', { name: 'Topologia Live', exact: true }).click();
  expect(await a11yProblems(page), 'mappa panoramica dark').toEqual([]);
  await page.getByRole('button', { name: 'Tutti i server', exact: true }).click();
  expect(await a11yProblems(page), 'schede panoramica dark').toEqual([]);

  await page.goto('/disks');
  await expect(page.getByRole('heading', { level: 1, name: 'Dischi e RAID' })).toBeVisible();
  expect(await a11yProblems(page), 'bay dischi dark').toEqual([]);
  await page.getByRole('button', { name: 'Mappa RAID' }).click();
  expect(await a11yProblems(page), 'mappa RAID dark').toEqual([]);
  await page.getByRole('button', { name: 'Tabella' }).click();
  expect(await a11yProblems(page), 'tabella dischi dark').toEqual([]);

  await page.getByRole('button', { name: 'Bay dischi' }).click();
  await page.getByRole('button', { name: 'Attiva tema chiaro' }).click();
  await expect(page.locator('html')).toHaveClass(/\blight\b/);
  expect(await a11yProblems(page), 'bay dischi light').toEqual([]);

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Panoramica' })).toBeVisible();
  expect(await a11yProblems(page), 'panoramica light').toEqual([]);

  await page.goto('/sites/Milano');
  await expect(page.getByRole('heading', { level: 1, name: 'Milano' })).toBeVisible();
  expect(await a11yProblems(page), 'sede Milano light').toEqual([]);
  await page.getByRole('button', { name: 'Attiva tema scuro' }).click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  expect(await a11yProblems(page), 'sede Milano dark').toEqual([]);
});
