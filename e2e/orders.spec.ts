import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('un villageois de l’historique retrouve ses commandes et leur détail', async ({ page }) => {
  await loginAs(page, 'V-0003');
  await page.getByRole('link', { name: 'Mes commandes' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mes commandes' })).toBeVisible();
  await expect(page.getByText(/\d+ commandes, page 1 sur \d+/)).toBeVisible();

  await page.getByRole('row').nth(1).getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1, name: /^Commande du / })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Produits de la commande' }).getByRole('listitem').first()).toBeVisible();

  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations.map((v) => `${v.id} : ${v.help}`)).toEqual([]);
});

test('la liste des commandes est accessible', async ({ page }) => {
  await loginAs(page, 'V-0004');
  await page.goto('/mes-commandes');
  await expect(page.getByRole('table')).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations.map((v) => `${v.id} : ${v.help}`)).toEqual([]);
});
