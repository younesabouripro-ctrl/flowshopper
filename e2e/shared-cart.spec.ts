import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('panier partagé : un villageois rejoint avec le code, ses ajouts apparaissent en direct chez le créateur', async ({ browser, page }) => {
  const phone = test.info().project.name === 'smartphone';
  const [ownerId, memberId] = phone ? ['V-0052', 'V-0053'] : ['V-0050', 'V-0051'];

  // Le créateur a un produit dans son panier et le partage.
  await loginAs(page, ownerId);
  await page.request.post('/api/shared-cart/leave');
  await page.request.delete('/api/cart');
  const { items } = (await (await page.request.get('/api/products?limit=40')).json()) as { items: { id: string; stock: number }[] };
  const [first, second] = items.filter((p) => p.stock >= 5);
  await page.request.post('/api/cart/items', { data: { productId: first.id } });
  await page.goto('/panier');
  const ownerPanel = page.getByRole('region', { name: 'Panier partagé' });
  await ownerPanel.getByRole('button', { name: 'Partager ce panier' }).click();
  const code = (await ownerPanel.locator('.shared-code [aria-hidden="true"]').textContent())!.trim();
  expect(code).toMatch(/^[A-Z2-9]{6}$/);

  // Un autre villageois rejoint avec le code.
  const memberContext = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    storageState: { cookies: [], origins: (await page.context().storageState()).origins },
  });
  const member = await memberContext.newPage();
  await loginAs(member, memberId);
  await member.request.post('/api/shared-cart/leave');
  await member.goto('/panier');
  const memberPanel = member.getByRole('region', { name: 'Panier partagé' });
  await memberPanel.getByRole('button', { name: 'Rejoindre un panier partagé' }).click();
  await memberPanel.getByLabel('Code du panier partagé').fill(code.toLowerCase());
  await memberPanel.getByRole('button', { name: 'Rejoindre' }).click();
  await expect(member.getByRole('heading', { level: 1, name: `Panier partagé de ${ownerId}` })).toBeVisible();
  await expect(member.getByRole('button', { name: /^Payer/ })).toHaveCount(0);
  await expect(member.getByText(`${ownerId} paiera ce panier partagé`, { exact: false })).toBeVisible();

  // Le créateur voit l'invité arriver, puis son ajout, sans recharger.
  await expect(ownerPanel.getByText(`Avec ${memberId}.`, { exact: false })).toBeVisible();
  await member.request.post('/api/cart/items', { data: { productId: second.id, quantity: 2 } });
  await expect(page.getByText(`Ajouté par ${memberId}`)).toBeVisible();

  const results = await new AxeBuilder({ page: member }).withTags(WCAG_TAGS).analyze();
  expect(results.violations.map((v) => `${v.id} : ${v.help}`)).toEqual([]);

  // Le créateur arrête le partage : l'invité retrouve son propre panier, en direct.
  await ownerPanel.getByRole('button', { name: 'Arrêter le partage' }).click();
  await expect(member.getByRole('heading', { level: 1, name: /^Mon panier$/ })).toBeVisible();
  await memberContext.close();
});
