import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { RECO_MOCK_PORT } from '../playwright.config';
import { loginAs } from './helpers';

const MOCK = `http://localhost:${RECO_MOCK_PORT}`;
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// Chaque test repart d'un mock en scénario normal.
test.afterEach(async ({ request }) => {
  await request.post(`${MOCK}/__mock/reset`);
});

test('un visiteur voit « Populaire sur l’île », avec une raison pour chaque produit', async ({ page }) => {
  await page.goto('/');
  const block = page.getByRole('region', { name: 'Populaire sur l’île' });
  await expect(block).toBeVisible();
  await expect(block.getByRole('listitem')).toHaveCount(4);
  await expect(block.locator('.reco-reason').first()).not.toBeEmpty();
  expect(await page.evaluate(() => window.innerWidth)).toBe(page.viewportSize()!.width);

  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations.map((v) => `${v.id} : ${v.help}`)).toEqual([]);
});

test('un villageois retrouve ses produits habituels et en ajoute un au panier', async ({ page }) => {
  await loginAs(page, 'V-0011');
  const block = page.getByRole('region', { name: 'N’oubliez pas…' });
  await expect(block).toBeVisible();
  await expect(page.getByRole('region', { name: 'Sélectionnés pour vous' })).toBeVisible();

  const cartLink = page.getByRole('link', { name: /^Panier \d/ });
  const before = Number((await cartLink.getAttribute('aria-label'))?.match(/\d+/)?.[0] ?? (await cartLink.textContent())?.match(/\d+/)?.[0]);
  await block.getByRole('button', { name: /^Ajouter au panier/ }).first().click();
  await expect(cartLink).toHaveAccessibleName(new RegExp(`^Panier ${before + 1} article`));
});

test('la fiche produit propose « Vous aimerez aussi »', async ({ page }) => {
  await page.goto('/produit/FS-0001');
  const block = page.getByRole('region', { name: 'Vous aimerez aussi' });
  await expect(block).toBeVisible();
  // Le bloc défile dans sa propre rangée : la page ne s'élargit pas, même sur smartphone.
  // (window.innerWidth s'agrandit si le navigateur dézoome : il doit rester égal à la largeur de l'écran)
  expect(await page.evaluate(() => window.innerWidth)).toBe(page.viewportSize()!.width);
  await block.getByRole('link').first().click();
  await expect(page).toHaveURL(/\/produit\/FS-\d{4}$/);
});

test('la boutique marche quand le service est en panne', async ({ page, request }) => {
  await request.post(`${MOCK}/__mock/scenario`, { data: { scenario: 'internal_error' } });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Tous les produits' })).toBeVisible();
  await expect(page.locator('.grid .card').first()).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByRole('region', { name: 'Populaire sur l’île' })).toHaveCount(0);
});

test('la boutique n’attend pas un service trop lent (plus de 800 ms)', async ({ page, request }) => {
  await request.post(`${MOCK}/__mock/scenario`, { data: { scenario: 'slow', slow_ms: 3000 } });
  await page.goto('/produit/FS-0001');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // Le site abandonne à 800 ms : le bloc n'apparaît jamais, même en attendant plus longtemps que le service.
  await page.waitForTimeout(3500);
  await expect(page.getByRole('region', { name: 'Vous aimerez aussi' })).toHaveCount(0);
});

test('les événements du site arrivent au service de recommandation', async ({ page, request }) => {
  await page.goto('/produit/FS-0007');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto('/');
  await page.getByLabel('Rechercher un produit').fill('milk');
  await page.getByLabel('Rechercher un produit').press('Enter');
  await expect(page.locator('.grid .card').first()).toBeVisible();
  // Le navigateur envoie ses événements au site toutes les 5 s, puis le site les transmet au service.
  await expect
    .poll(
      async () => {
        const { accepted } = await (await request.get(`${MOCK}/__mock/events`)).json();
        return accepted.map((e: { type: string; product_id?: string; result_count?: number }) =>
          e.type === 'product_viewed' ? `${e.type}:${e.product_id}` : `${e.type}:${typeof e.result_count}`,
        );
      },
      { timeout: 20_000, intervals: [1000] },
    )
    .toEqual(expect.arrayContaining(['product_viewed:FS-0007', 'search_performed:number']));
});

test('un villageois refait son panier habituel en un clic', async ({ page }) => {
  await loginAs(page, 'V-0012');
  await page.goto('/panier');
  const clear = page.getByRole('button', { name: 'Vider le panier' });
  if (await clear.isVisible()) await clear.click();
  const block = page.getByRole('region', { name: 'Vos produits habituels' });
  await expect(block).toBeVisible();
  await block.getByRole('button', { name: /^Tout ajouter au panier \(\d+\)$/ }).click();
  await expect(block.getByRole('status')).toContainText('ajouté');
  await expect(page.getByRole('heading', { level: 2, name: 'Récapitulatif' })).toBeVisible();
});

test('la fiche d’un produit en rupture propose « Remplacer par… »', async ({ page }) => {
  await page.goto('/produit/FS-0014');
  await expect(page.getByText('Rupture de stock').first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Remplacer par…' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Vous aimerez aussi' })).toHaveCount(0);
});

test('la recherche d’un villageois est triée selon ses habitudes', async ({ page }) => {
  await page.goto('/?q=milk');
  await expect(page.getByText(/^\d+ produits?, page 1 sur \d+$/)).toBeVisible();
  await loginAs(page, 'V-0013');
  await page.goto('/?q=milk');
  await expect(page.getByText(/Triés selon vos habitudes d’achat\.$/)).toBeVisible();
});
