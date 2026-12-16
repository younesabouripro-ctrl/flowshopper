import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('un nouveau villageois crée son compte, se déconnecte et se reconnecte avec son PIN', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Se connecter', exact: true }).click();
  await page.getByRole('link', { name: 'Créer mon compte' }).click();

  await page.getByLabel('Code PIN', { exact: true }).fill('2580');
  await page.getByLabel('Retapez le code PIN').fill('2580');
  await page.getByRole('button', { name: 'Créer mon compte' }).click();

  const newId = page.locator('.new-id');
  await expect(newId).toHaveText(/^V-\d{4}$/);
  const id = (await newId.textContent())!.trim();

  await page.getByRole('link', { name: 'Continuer' }).click();
  await page.getByRole('link', { name: 'Passer cette étape' }).click();
  // L'identifiant est affiché dans l'en-tête, comme lien vers « Mon profil »
  await expect(page.getByRole('link', { name: `Mon profil, ${id}` })).toBeVisible();

  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await page.getByRole('link', { name: 'Se connecter', exact: true }).click();
  await page.getByLabel('Identifiant').fill(id.toLowerCase().replace('-', '')); // « v1001 » est accepté aussi
  await page.getByLabel('Code PIN (4 chiffres)').fill('2580');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tous les produits' })).toBeVisible();
  await expect(page.getByRole('link', { name: `Mon profil, ${id}` })).toBeVisible();
});

test('un mauvais PIN affiche une erreur claire', async ({ page }) => {
  await page.goto('/connexion');
  await page.getByLabel('Identifiant').fill('S-0001');
  await page.getByLabel('Code PIN (4 chiffres)').fill('0001');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('alert')).toContainText('Code PIN incorrect');
});

test('l’équipe de Nook se connecte avec son rôle', async ({ page }) => {
  await page.goto('/connexion');
  await page.getByLabel('Identifiant').fill('S-0001');
  await page.getByLabel('Code PIN (4 chiffres)').fill('4826');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByText('S-0001', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
});

for (const path of ['/connexion', '/inscription']) {
  test(`aucune erreur d’accessibilité automatique détectée sur ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations.map((v) => `${v.id} : ${v.help}`)).toEqual([]);
  });
}
