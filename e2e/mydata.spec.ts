import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('un villageois voit ce qui est gardé sur lui, puis efface son compte', async ({ page }) => {
  // Nouveau villageois (le navigateur des tests a déjà tout accepté)
  await page.goto('/inscription');
  await page.getByLabel('Code PIN', { exact: true }).fill('2580');
  await page.getByLabel('Retapez le code PIN').fill('2580');
  await page.getByRole('button', { name: 'Créer mon compte' }).click();
  const id = (await page.locator('.new-id').textContent())!.trim();
  await page.getByRole('link', { name: 'Continuer' }).click();
  await page.getByRole('link', { name: 'Passer cette étape' }).click();

  // Une action à retrouver : la fiche d'un produit (envoyée au service dans la seconde, en e2e)
  await page.goto('/produit/FS-0001');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));

  await page.getByRole('contentinfo').getByRole('link', { name: 'Mes données' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mes données' })).toBeVisible();
  await expect(page.getByText(id, { exact: true })).toBeVisible();
  const table = page.getByRole('table', { name: /Vos actions/ });
  await expect(table.getByRole('row', { name: /Fiche produit vue/ })).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);

  // Effacement : confirmation en retapant l'identifiant
  await page.getByRole('button', { name: 'Effacer mon compte…' }).click();
  await page.getByLabel(`Pour confirmer, tapez votre identifiant (${id})`).fill(id);
  await page.getByRole('button', { name: 'Effacer définitivement' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Votre compte est effacé' })).toBeFocused();
  await expect(page.getByText('Notre service de recommandation a aussi effacé vos données.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Se connecter', exact: true })).toBeVisible();

  // Le compte n'existe plus
  await page.goto('/connexion');
  await page.getByLabel('Identifiant').fill(id);
  await page.getByLabel('Code PIN (4 chiffres)').fill('2580');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('alert')).toContainText(`Aucun compte ${id}`);
});
