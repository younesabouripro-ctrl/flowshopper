import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('un villageois remplit son panier, change les quantités puis le vide', async ({ page }) => {
  await loginAs(page, 'V-0005');

  // Le panier est gardé côté serveur : on repart d'un panier vide.
  await page.goto('/panier');
  const clear = page.getByRole('button', { name: 'Vider le panier' });
  if (await clear.isVisible()) await clear.click();
  await expect(page.getByText('Votre panier est vide.')).toBeVisible();

  await page.goto('/produit/FS-0001');
  const cartLink = page.getByRole('link', { name: /^Panier \d/ });
  await expect(cartLink).toHaveAccessibleName('Panier 0 article');
  // Le bouton de la fiche, pas ceux du bloc « Vous aimerez aussi »
  await page.locator('.buy-box').getByRole('button', { name: /^Ajouter au panier/ }).click();
  await expect(cartLink).toHaveAccessibleName('Panier 1 article');
  await expect(page.getByRole('status').filter({ hasText: 'ajouté au panier' })).toHaveCount(1);

  await cartLink.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mon panier' })).toBeVisible();
  await page.getByRole('button', { name: /^Ajouter un / }).click();
  await expect(cartLink).toHaveAccessibleName('Panier 2 articles');

  // Pas de défilement horizontal, même sur smartphone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  // Et pas de dézoom : la largeur vue par la page reste celle de l'écran.
  expect(await page.evaluate(() => window.innerWidth)).toBe(page.viewportSize()!.width);

  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations.map((v) => `${v.id} : ${v.help}`)).toEqual([]);

  // Le panier survit au rechargement de la page (il est gardé côté serveur).
  await page.reload();
  await expect(page.getByRole('link', { name: 'Panier 2 articles' })).toBeVisible();

  await page.getByRole('button', { name: /^Retirer [^u]/ }).click();
  await expect(page.getByText('Votre panier est vide.')).toBeVisible();
});

test('un visiteur non connecté est invité à se connecter pour acheter', async ({ page }) => {
  await page.goto('/produit/FS-0001');
  await expect(page.getByRole('link', { name: 'Se connecter pour acheter' })).toHaveAttribute('href', '/connexion');
});
