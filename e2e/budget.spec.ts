import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('aide au budget : budget dépassé, produit moins cher proposé avec sa raison, remplacé d’un clic', async ({ page }) => {
  await loginAs(page, test.info().project.name === 'smartphone' ? 'V-0038' : 'V-0037');
  // Deux baguettes de marques différentes : la plus chère va dans le panier.
  const { items } = (await (await page.request.get('/api/products?q=Baguette&limit=20')).json()) as {
    items: { id: string; name: string; brand: string; priceBells: number; stock: number }[];
  };
  const baguettes = items.filter((p) => / Baguette 1 piece$/.test(p.name) && p.stock >= 2).sort((a, b) => b.priceBells - a.priceBells);
  const dear = baguettes[0];
  await page.request.delete('/api/cart');
  await page.request.post('/api/cart/items', { data: { productId: dear.id, quantity: 2 } });
  await page.request.put('/api/me/budget', { data: { budgetBells: null } });

  await page.goto('/panier');
  const section = page.getByRole('region', { name: 'Mon budget' });
  await section.getByRole('button', { name: 'Fixer un budget' }).click();
  await section.getByLabel('Budget pour mes courses, en clochettes').fill(String(dear.priceBells * 2 - 10));
  await section.getByRole('button', { name: 'Enregistrer le budget' }).click();

  await expect(section.locator('p.budget-status')).toContainText('Budget dépassé de 10 clochettes');
  await expect(section.getByRole('heading', { name: 'Pour rester dans votre budget' })).toBeVisible();
  const item = section.getByRole('listitem').first();
  await expect(item).toContainText('clochettes de moins.');
  await expect(section.getByText('Avec ces remplacements, votre panier rentre dans votre budget.')).toBeVisible();

  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations.map((v) => `${v.id} : ${v.help}`)).toEqual([]);

  await item.getByRole('button', { name: /^Remplacer/ }).click();
  await expect(section.locator('p.budget-status')).toContainText(/Il vous reste \d+ clochettes sur/);
  const cart = (await (await page.request.get('/api/cart')).json()) as { lines: { product: { id: string }; quantity: number }[] };
  expect(cart.lines).toHaveLength(1);
  expect(cart.lines[0].product.id).not.toBe(dear.id);
  expect(cart.lines[0].quantity).toBe(2);
});
