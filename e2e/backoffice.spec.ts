import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function staffLogin(page: Page, id: string, pin: string) {
  await page.goto('/connexion');
  await page.getByLabel('Identifiant').fill(id);
  await page.getByLabel('Code PIN (4 chiffres)').fill(pin);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('link', { name: 'Back-office' })).toBeVisible();
}

test('le gérant parcourt les 4 vues du back-office, sans identifiant de villageois affiché', async ({ page }) => {
  await staffLogin(page, 'S-0001', '4826');
  await page.getByRole('link', { name: 'Back-office' }).click();

  const views: [string, string][] = [
    ['Ventes et stock', 'Les 10 produits les plus vendus'],
    ['Données d’un villageois', 'Les 50 villageois les plus actifs'],
    ['Flux de données', 'Événements par type et par statut'],
    ['Recommandations et usage', 'Suggestions par fonctionnalité'],
  ];
  for (const [name, table] of views) {
    await page.getByRole('navigation', { name: 'Back-office' }).getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.getByRole('table', { name: new RegExp(table) })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations, name).toEqual([]);
  }

  // Un villageois, sous pseudonyme
  await page.getByRole('navigation', { name: 'Back-office' }).getByRole('link', { name: 'Données d’un villageois' }).click();
  await page.getByRole('table').getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1, name: /^Villageois [0-9a-f]{8}$/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Achats' })).toBeVisible();
  expect(await page.locator('main').textContent()).not.toMatch(/V-\d{4}/);
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
});

test('l’employé ne voit que « Ventes et stock »', async ({ page }) => {
  await staffLogin(page, 'S-0002', '1357');
  await page.goto('/equipe/flux');
  await expect(page.getByRole('heading', { level: 1, name: 'Accès réservé' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Back-office' });
  await expect(nav.getByRole('link')).toHaveText(['Ventes et stock']);
  await nav.getByRole('link', { name: 'Ventes et stock' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Ventes et stock' })).toBeVisible();
});

test('le back-office se met à jour en direct, sans recharger la page', async ({ page, request }) => {
  await staffLogin(page, 'S-0001', '4826');
  await page.goto('/equipe/flux');
  await expect(page.getByText('En direct')).toBeVisible();
  const received = page.locator('.bo-stats div').filter({ hasText: 'Reçus par le service' }).locator('dd');
  const pending = page.locator('.bo-stats div').filter({ hasText: 'En attente d’envoi' }).locator('dd');
  await expect(pending).toBeVisible();
  const before = Number((await received.textContent())!.replace(/\D/g, '')) + Number((await pending.textContent())!.replace(/\D/g, ''));

  // Un visiteur (autre navigateur) regarde trois produits
  const events = ['FS-0001', 'FS-0002', 'FS-0003'].map((id) => ({
    type: 'product_viewed',
    session_id: 'e2e-direct',
    occurred_at: new Date().toISOString(),
    product_id: id,
  }));
  await request.post('/api/events', { data: { events } });

  await expect
    .poll(async () => Number((await received.textContent())!.replace(/\D/g, '')) + Number((await pending.textContent())!.replace(/\D/g, '')), {
      timeout: 10_000,
    })
    .toBe(before + 3);
});
