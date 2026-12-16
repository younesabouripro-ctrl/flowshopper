import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { PREVIEW_PORT } from '../playwright.config';
import { loginAs } from './helpers';

// Mode hors ligne (bonus) : sur le site construit, où le service worker est actif.
test.use({ baseURL: `http://localhost:${PREVIEW_PORT}` });

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('hors ligne : les pages déjà vues s’ouvrent, le panier se modifie, et tout part au retour de la connexion', async ({ page, context }) => {
  await loginAs(page, test.info().project.name === 'smartphone' ? 'V-0055' : 'V-0054');
  await page.request.delete('/api/cart');
  // Le service worker s'installe, puis prend la main sur la page.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

  // Pages consultées en ligne (gardées par le service worker).
  const { items } = (await (await page.request.get('/api/products?limit=10')).json()) as { items: { id: string; name: string; stock: number }[] };
  const product = items.find((p) => p.stock >= 3)!;
  await page.goto(`/produit/${product.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto('/panier');
  await expect(page.getByRole('heading', { level: 1, name: 'Mon panier' })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Tous les produits' })).toBeVisible();

  // Coupure : la page se recharge quand même, et le bandeau dit ce qui marche.
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Tous les produits' })).toBeVisible();
  await expect(page.getByText('Vous êtes hors ligne.')).toBeVisible();

  await page.goto(`/produit/${product.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.getByRole('button', { name: /^Ajouter au panier/ }).first().click();
  await expect(page.getByRole('link', { name: 'Panier 1 article' })).toBeVisible();
  await expect(page.getByText('1 changement du panier en attente.', { exact: false })).toBeVisible();

  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations.map((v) => `${v.id} : ${v.help}`)).toEqual([]);

  // La connexion revient : le changement part tout seul.
  await context.setOffline(false);
  await expect(page.getByText('Connexion revenue : 1 changement du panier envoyé.', { exact: false })).toBeVisible();
  const cart = (await (await page.request.get('/api/cart')).json()) as { lines: { product: { id: string }; quantity: number }[] };
  expect(cart.lines).toEqual([expect.objectContaining({ product: expect.objectContaining({ id: product.id }), quantity: 1 })]);
});
