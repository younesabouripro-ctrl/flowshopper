import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';

vi.mock('../src/lib/tracking', () => ({ track: vi.fn(), trackFeature: vi.fn(), setTrackingUser: vi.fn(), setTrackingConsent: vi.fn() }));

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const OPTIONS = { diets: ['vegetarian', 'vegan', 'gluten_free'], allergens: ['gluten', 'milk', 'nuts'], categories: ['Bakery', 'Dairy & Eggs'] };

let saved: unknown[];
let saveAnswer: { status: number; body: unknown } | null;

beforeEach(() => {
  saved = [];
  saveAnswer = null;
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/auth/me') return json({ account: { id: 'V-1001', role: 'villager' } });
      if (url === '/api/cart') return json({ lines: [], itemCount: 0, totalBells: 0 });
      if (url === '/api/me/preferences' && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        saved.push(body);
        return saveAnswer ? json(saveAnswer.body, saveAnswer.status) : json({ ...body, synced: true });
      }
      if (url === '/api/me/preferences') return json({ diets: [], allergens: ['milk'], favoriteCategories: [], options: OPTIONS });
      if (url.startsWith('/api/recommendations/')) return json({ feature: 'popular', fallback: false, items: [] });
      if (url.startsWith('/api/categories')) return json([]);
      if (url.startsWith('/api/products?')) return json({ total: 0, items: [] });
      return json({}, 404);
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

describe('première visite et profil', () => {
  it('pose trois questions en français, coche ce qui est déjà connu, et mène à la boutique après l’enregistrement', async () => {
    const user = userEvent.setup();
    renderAt('/bienvenue');
    // On attend le focus : il arrive juste après l'affichage du titre (plus tard sur une machine chargée).
    const title = await screen.findByRole('heading', { level: 1, name: 'Bienvenue sur l’île, V-1001' });
    await waitFor(() => expect(title).toHaveFocus());
    const allergies = await screen.findByRole('group', { name: 'Vos allergies' }, { timeout: 3000 });
    expect(within(allergies).getByRole('checkbox', { name: 'Lait' })).toBeChecked();
    expect(within(allergies).getByRole('checkbox', { name: 'Fruits à coque' })).not.toBeChecked();

    await user.click(within(screen.getByRole('group', { name: 'Votre régime alimentaire' })).getByRole('checkbox', { name: 'Végétarien' }));
    await user.click(within(allergies).getByRole('checkbox', { name: 'Fruits à coque' }));
    await user.click(within(screen.getByRole('group', { name: 'Vos rayons préférés' })).getByRole('checkbox', { name: 'Boulangerie' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer et commencer mes courses' }));

    expect(saved).toEqual([{ diets: ['vegetarian'], allergens: ['milk', 'nuts'], favoriteCategories: ['Bakery'] }]);
    expect(await screen.findByRole('heading', { level: 1, name: 'Tous les produits' }, { timeout: 3000 })).toBeInTheDocument();
  });

  it('permet de passer la première visite sans rien déclarer', async () => {
    const user = userEvent.setup();
    renderAt('/bienvenue');
    await user.click(await screen.findByRole('link', { name: 'Passer cette étape' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Tous les produits' })).toBeInTheDocument();
    expect(saved).toEqual([]);
  });

  it('enregistre le profil, le confirme, et affiche l’erreur du serveur si une valeur est refusée', async () => {
    const user = userEvent.setup();
    renderAt('/mon-profil');
    await user.click(await screen.findByRole('checkbox', { name: 'Lait' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer mes préférences' }));
    expect(saved.at(-1)).toEqual({ diets: [], allergens: [], favoriteCategories: [] });
    expect(await screen.findByText('Préférences enregistrées.')).toBeInTheDocument();

    saveAnswer = { status: 400, body: { error: 'invalid_preferences', message: 'Valeur inconnue pour diets : carnivore.' } };
    await user.click(screen.getByRole('button', { name: 'Enregistrer mes préférences' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Valeur inconnue pour diets : carnivore.');
  });

  it('donne accès au profil depuis l’en-tête, par l’identifiant du villageois', async () => {
    renderAt('/');
    expect(await screen.findByRole('link', { name: 'Mon profil, V-1001' })).toHaveAttribute('href', '/mon-profil');
  });
});
