import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// Navigateur vierge : personne n'a encore choisi.
test.use({ storageState: { cookies: [], origins: [] } });

test('un visiteur voit le bandeau, refuse, et aucun événement ne part', async ({ page }) => {
  const posted: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/events') && r.method() === 'POST') posted.push(r.postData() ?? '');
  });

  await page.goto('/');
  const banner = page.getByRole('region', { name: 'Vos données, votre choix' });
  await expect(banner).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);

  // Aucun événement avant le choix…
  await page.goto('/produit/FS-0001');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(banner).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));

  // … ni après un refus.
  await banner.getByRole('button', { name: 'Tout refuser' }).click();
  await expect(banner).toBeHidden();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Populaire sur l’île' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.waitForTimeout(300);
  expect(posted).toEqual([]);

  // Le choix est gardé : pas de bandeau au retour.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Tous les produits' })).toBeVisible();
  await expect(banner).toBeHidden();
});

test('un villageois qui refuse la personnalisation garde « Populaire sur l’île », et peut changer d’avis', async ({ page }) => {
  // Un villageois par écran : le choix enregistré sur le serveur ne déborde pas d'un projet sur l'autre.
  const id = test.info().project.name === 'smartphone' ? 'V-0022' : 'V-0021';
  await loginAs(page, id);

  await page.goto('/confidentialite');
  await expect(page.getByRole('heading', { level: 1, name: 'Vos données et vos choix' })).toBeVisible();
  const perso = page.getByRole('checkbox', { name: 'Suggestions personnalisées' });
  await perso.setChecked(false);
  await page.getByRole('checkbox', { name: 'Statistiques d’usage' }).setChecked(true);
  await page.getByRole('button', { name: 'Enregistrer mes choix' }).click();
  await expect(page.getByText('suggestions personnalisées refusées', { exact: false })).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);

  await page.getByRole('link', { name: 'Flowshopper, accueil' }).click();
  await expect(page.getByRole('heading', { name: 'Populaire sur l’île' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'N’oubliez pas…' })).toHaveCount(0);

  await page.goto('/confidentialite');
  await page.getByRole('checkbox', { name: 'Suggestions personnalisées' }).setChecked(true);
  await page.getByRole('button', { name: 'Enregistrer mes choix' }).click();
  await expect(page.getByText('suggestions personnalisées acceptées', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: 'Flowshopper, accueil' }).click();
  await expect(page.getByRole('heading', { name: 'N’oubliez pas…' })).toBeVisible();
});
