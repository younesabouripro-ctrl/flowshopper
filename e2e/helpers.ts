import { expect, type Page } from '@playwright/test';

/** Connexion d'un villageois de l'historique ; choisit le PIN si c'est sa première connexion. */
export async function loginAs(page: Page, id: string, pin = '2580') {
  await page.goto('/connexion');
  await page.getByLabel('Identifiant').fill(id);
  await page.getByLabel('Code PIN (4 chiffres)').fill(pin);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  const choose = page.getByRole('heading', { name: 'Choisissez votre code PIN' });
  const home = page.getByRole('heading', { level: 1, name: 'Tous les produits' });
  await expect(choose.or(home)).toBeVisible();
  if (await choose.isVisible()) {
    await page.getByLabel('Nouveau code PIN').fill(pin);
    await page.getByLabel('Retapez le code PIN').fill(pin);
    await page.getByRole('button', { name: 'Enregistrer et me connecter' }).click();
    await expect(home).toBeVisible();
  }
}
