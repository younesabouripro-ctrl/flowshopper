import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

// Alertes du back-office (bonus) : un villageois paie (faux Stripe local), le stock passe sous le seuil,
// et l'alerte apparaît dans le back-office déjà ouvert, sans recharger.

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('une vente qui fait passer un produit en stock bas lève une alerte en direct dans le back-office', async ({ browser, page }) => {
  // Le gérant a le back-office ouvert sur un ordinateur (même choix de consentement que les autres tests).
  const staffContext = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    storageState: await page.context().storageState(),
    viewport: { width: 1280, height: 900 },
  });
  const staff = await staffContext.newPage();
  await staff.goto('/connexion');
  await staff.getByLabel('Identifiant').fill('S-0001');
  await staff.getByLabel('Code PIN (4 chiffres)').fill('4826');
  await staff.getByRole('button', { name: 'Se connecter' }).click();
  await expect(staff.getByRole('link', { name: 'Back-office' })).toBeVisible();
  await staff.goto('/equipe/ventes');
  const panel = staff.getByRole('complementary', { name: /Alertes/ });
  await expect(panel).toBeVisible();
  await expect(staff.getByText('En direct')).toBeVisible();

  // Un villageois achète 1 exemplaire d'un produit dont il restera entre 1 et 5.
  const shopper = page;
  await loginAs(shopper, test.info().project.name === 'smartphone' ? 'V-0036' : 'V-0035');
  const { items } = (await (await shopper.request.get('/api/products?limit=100')).json()) as {
    items: { id: string; name: string; stock: number; priceBells: number }[];
  };
  const all = [...items];
  for (let offset = 100; all.filter((p) => p.stock >= 3 && p.stock <= 6 && p.priceBells >= 50).length < 2 && offset < 900; offset += 100) {
    all.push(...((await (await shopper.request.get(`/api/products?limit=100&offset=${offset}`)).json()) as { items: typeof items }).items);
  }
  // Un produit différent par appareil : les deux projets tournent en même temps.
  const candidates = all.filter((p) => p.stock >= 3 && p.stock <= 6 && p.priceBells >= 50);
  const product = candidates[test.info().project.name === 'smartphone' ? 1 : 0];
  await shopper.request.delete('/api/cart');
  await shopper.request.post('/api/cart/items', { data: { productId: product.id, quantity: 1 } });
  await shopper.goto('/panier');
  await shopper.getByRole('button', { name: /^Payer \d/ }).click();
  await shopper.getByRole('button', { name: 'Payer avec la carte de test 4242' }).click();
  await expect(shopper.getByRole('heading', { level: 1, name: 'Commande confirmée' })).toBeVisible({ timeout: 10_000 });

  // L'alerte arrive dans le back-office, sans rechargement.
  const item = panel.getByRole('listitem').filter({ hasText: `Stock bas : ${product.name}` });
  await expect(item).toBeVisible();
  await expect(item).toContainText('À surveiller');
  await expect(item).toContainText(`Plus que ${product.stock - 1} en stock`);

  const results = await new AxeBuilder({ page: staff }).withTags(WCAG_TAGS).analyze();
  expect(results.violations.map((v) => `${v.id} : ${v.help}`)).toEqual([]);

  // « Vu » : l'alerte reste affichée, marquée comme vue par le gérant.
  // (Base e2e réutilisée en local : l'alerte de ce produit peut déjà avoir été vue lors d'un passage précédent.)
  const seen = item.getByRole('button', { name: /^Vu :/ });
  if (await seen.isVisible()) await seen.click();
  await expect(item).toContainText('Vue par S-0001');

  await staffContext.close();
});
