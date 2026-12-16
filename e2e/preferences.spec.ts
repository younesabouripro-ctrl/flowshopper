import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('un nouveau villageois déclare ses préférences, et les recommandations les respectent', async ({ page }) => {
  await page.goto('/inscription');
  await page.getByLabel('Code PIN', { exact: true }).fill('2580');
  await page.getByLabel('Retapez le code PIN').fill('2580');
  await page.getByRole('button', { name: 'Créer mon compte' }).click();
  await page.getByRole('link', { name: 'Continuer' }).click();

  await expect(page.getByRole('heading', { level: 1, name: /^Bienvenue sur l’île, V-\d{4}$/ })).toBeFocused();
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations.map((v) => `${v.id} : ${v.help}`)).toEqual([]);

  // Au clavier : la case se coche avec la barre d'espace.
  await page.getByRole('group', { name: 'Vos allergies' }).getByRole('checkbox', { name: 'Fruits à coque' }).focus();
  await page.keyboard.press('Space');
  await page.getByRole('group', { name: 'Votre régime alimentaire' }).getByRole('checkbox', { name: 'Végétarien' }).check();
  await page.getByRole('group', { name: 'Vos rayons préférés' }).getByRole('checkbox', { name: 'Boulangerie' }).check();
  await page.getByRole('button', { name: 'Enregistrer et commencer mes courses' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tous les produits' })).toBeVisible();

  // Le service a reçu l'allergie : aucune suggestion ne contient de fruits à coque, ni d'allergènes inconnus.
  const reco = await (await page.request.get('/api/recommendations/cold_start?k=20')).json();
  expect(reco.items.length).toBeGreaterThan(0);
  for (const { product } of reco.items) {
    expect(product.allergens).not.toBeNull();
    expect(product.allergens).not.toContain('nuts');
  }

  // Le profil garde les choix.
  await page.getByRole('link', { name: /^Mon profil, V-\d{4}$/ }).click();
  await expect(page.getByRole('checkbox', { name: 'Fruits à coque' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Végétarien' })).toBeChecked();
});

test('un villageois de l’historique retrouve et modifie ses préférences', async ({ page }, info) => {
  // Un villageois par écran : les deux projets partagent la même base.
  const [id, rayon] = info.project.name === 'ordinateur' ? ['V-0002', 'Produits laitiers & œufs'] : ['V-0003', 'Boulangerie'];
  await loginAs(page, id);
  await page.goto('/mon-profil');
  const box = page.getByRole('group', { name: 'Vos rayons préférés' }).getByRole('checkbox', { name: rayon });
  await expect(box).toBeChecked(); // déclaré dans users.csv
  await box.uncheck();
  await page.getByRole('button', { name: 'Enregistrer mes préférences' }).click();
  await expect(page.getByText('Préférences enregistrées.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('group', { name: 'Vos rayons préférés' }).getByRole('checkbox', { name: rayon })).not.toBeChecked();
});
