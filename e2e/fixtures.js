import { test as base, expect } from '@playwright/test';

/**
 * Come `test` di Playwright, ma ogni test fallisce se la pagina ha errori JavaScript
 * o se un'API risponde con un errore del server.
 */
export const test = base.extend({
  page: async ({ page }, use) => {
    const problems = [];
    page.on('pageerror', (err) => problems.push(`errore JavaScript: ${err.message}`));
    page.on('response', (res) => {
      if (res.url().includes('/api/') && res.status() >= 500)
        problems.push(`${res.status()} da ${res.url()}`);
    });
    await use(page);
    expect(problems, 'errori durante il test').toEqual([]);
  },
});

export { expect };

/** Scheda della pagina con questo titolo (ogni scheda è una sezione con il nome del titolo). */
export const card = (page, title) => page.getByRole('main').getByRole('region', { name: title, exact: true });

/** Elenco delle sedi nella barra laterale. */
export const sidebarSites = (page) => page.getByRole('navigation', { name: 'Sedi' });
