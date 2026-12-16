import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { loginAs } from './helpers';

// Paiement de bout en bout avec le faux Stripe local (mocks/stripe-test) : la CI n'a ni clé ni accès à Stripe.
// Le faux Stripe envoie ses webhooks signés 1,5 s après le paiement (FAKE_STRIPE_WEBHOOK_DELAY_MS, playwright.config.ts) :
// on voit donc la page attendre le webhook avant de confirmer.

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Un villageois par appareil testé : les deux projets ne se gênent pas. */
const villager = (desktop: string, phone: string) => (test.info().project.name === 'smartphone' ? phone : desktop);

/** Panier de 2 exemplaires d'un produit bien en stock ; rend le produit et son stock de départ. */
async function fillCart(page: Page) {
  const res = await page.request.get('/api/products?limit=100');
  const { items } = (await res.json()) as { items: { id: string; stock: number; priceBells: number }[] };
  const product = items.find((p) => p.stock >= 20 && p.priceBells >= 50)!;
  await page.request.delete('/api/cart');
  await page.request.post('/api/cart/items', { data: { productId: product.id, quantity: 2 } });
  return product;
}

test('un paiement de test confirme la commande par le webhook, et un autre onglet la voit apparaître en direct', async ({ page, context }) => {
  await loginAs(page, villager('V-0031', 'V-0032'));
  const product = await fillCart(page);

  // Deuxième onglet ouvert sur « Mes commandes » : il ne sera jamais rechargé.
  const other = await context.newPage();
  await other.goto('/mes-commandes');
  await expect(other.getByRole('heading', { level: 1, name: 'Mes commandes' })).toBeVisible();

  await page.goto('/panier');
  await page.getByRole('button', { name: /^Payer \d/ }).click();

  // Page de paiement (simulée) : la carte de test est acceptée.
  await expect(page.getByRole('heading', { level: 1, name: /^Payer/ })).toBeVisible();
  await page.getByRole('button', { name: 'Payer avec la carte de test 4242' }).click();

  // Retour sur le site : la commande n'est pas encore confirmée, le webhook n'est pas arrivé.
  await expect(page).toHaveURL(/\/paiement\/P-[0-9a-f]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Paiement en cours de vérification' })).toBeVisible();

  // Le webhook signé arrive : la page passe à « Commande confirmée » sans être rechargée.
  await expect(page.getByRole('heading', { level: 1, name: 'Commande confirmée' })).toBeVisible({ timeout: 10_000 });
  const orderId = (await page.getByRole('status').filter({ hasText: 'Commande confirmée :' }).textContent())!.match(/O-\d{6}/)![0];
  await expect(page.getByRole('link', { name: /^Panier 0 article/ })).toBeVisible();

  // L'autre onglet a reçu la commande en direct.
  await expect(other.getByText(`Nouvelle commande confirmée : ${orderId}.`)).toBeVisible();
  await expect(other.getByRole('row', { name: new RegExp(orderId) })).toBeVisible();

  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations.map((v) => `${v.id} : ${v.help}`)).toEqual([]);

  // Le stock a baissé de 2.
  const after = (await (await page.request.get(`/api/products/${product.id}`)).json()) as { stock: number };
  expect(after.stock).toBe(product.stock - 2);

  await page.getByRole('link', { name: 'Voir ma commande' }).click();
  await expect(page.getByRole('navigation', { name: 'Fil d’Ariane' })).toContainText(orderId);
});

test('carte refusée puis « Retour au site » : paiement annulé, panier intact, stock inchangé', async ({ page }) => {
  await loginAs(page, villager('V-0033', 'V-0034'));
  const product = await fillCart(page);

  await page.goto('/panier');
  await page.getByRole('button', { name: /^Payer \d/ }).click();
  await page.getByRole('button', { name: 'Essayer une carte refusée' }).click();
  await expect(page.getByRole('alert')).toHaveText('Votre carte a été refusée. Essayez une autre carte.');

  await page.getByRole('link', { name: 'Retour au site' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Paiement annulé' })).toBeVisible();
  await expect(page.getByText('Aucun montant n’a été débité. Votre panier est intact.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Panier 2 articles' })).toBeVisible();

  const after = (await (await page.request.get(`/api/products/${product.id}`)).json()) as { stock: number };
  expect(after.stock).toBe(product.stock);
});

test('le webhook refuse une signature invalide', async ({ request }) => {
  const res = await request.post('/api/webhooks/stripe', {
    headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=1,v1=faux' },
    data: { id: 'evt_faux', type: 'checkout.session.completed', data: { object: {} } },
  });
  expect(res.status()).toBe(400);
  expect((await res.json()).error).toBe('invalid_signature');
});
