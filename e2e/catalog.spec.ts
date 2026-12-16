import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('le catalogue s’affiche et la recherche fonctionne', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Tous les produits' })).toBeVisible();
  await expect(page.getByText(/896 produits/)).toBeVisible();

  await page.getByLabel('Rechercher un produit').fill('baguette');
  await page.getByLabel('Rechercher un produit').press('Enter');
  await expect(page.getByRole('link', { name: /Baguette/ }).first()).toBeVisible();

  await page.getByRole('link', { name: /Baguette/ }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: /Baguette/ })).toBeVisible();
  await expect(page.getByText(/clochettes/).first()).toBeVisible();
});

test('W1 : la vue d’un produit est enregistrée même si la page est fermée juste après', async ({ page, request }) => {
  const before = await (await request.get('/api/events/stats')).json();
  const viewsBefore = before.byType.product_viewed ?? 0;

  await page.goto('/produit/FS-0002');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // Fermeture immédiate : l'événement ne peut partir que par sendBeacon (pagehide).
  await page.close({ runBeforeUnload: true });

  await expect
    .poll(async () => (await (await request.get('/api/events/stats')).json()).byType.product_viewed ?? 0, {
      timeout: 5000,
    })
    .toBeGreaterThan(viewsBefore);
});

test('le site se parcourt au clavier, lien d’évitement compris', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Aller au contenu' })).toBeFocused();
});

for (const path of ['/', '/produit/FS-0001']) {
  test(`aucune erreur d’accessibilité automatique détectée sur ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText(/Chargement/)).toHaveCount(0);
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations.map((v) => `${v.id} : ${v.help}`)).toEqual([]);
  });
}
