import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import type { Cart, Product, Savings } from '../src/lib/types';

vi.mock('../src/lib/tracking', () => ({
  track: vi.fn(),
  trackFeature: vi.fn(),
  setTrackingUser: vi.fn(),
  setTrackingConsent: vi.fn(),
  getSessionId: () => 'onglet-test',
}));
import { track, trackFeature } from '../src/lib/tracking';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const product = (over: Partial<Product> = {}): Product => ({
  id: 'FS-0001', name: 'Coral Bay Gourmet Baguette 1 piece', brand: 'Coral Bay Gourmet', category: 'Food', subcategory: 'Bakery',
  description: '', size: 1, unit: 'piece', priceBells: 173, unitPriceBells: 173, unitPriceBasis: 'per piece', labels: [],
  allergens: ['gluten'], stock: 10, nutriscore: 'C', imageUrl: null,
  nutrition: { energyKcal: null, fatG: null, saturatedFatG: null, sugarsG: null, saltG: null, proteinG: null, fiberG: null },
  ...over,
});
const DEAR = product();
const CHEAP = product({ id: 'FS-0002', name: 'Flowshopper Basics Baguette 1 piece', brand: 'Flowshopper Basics', priceBells: 83 });

let quantities: Map<string, number>;
let budget: number | null;
let requested: { url: string; method: string; body: unknown }[];

const cartBody = (): Cart => {
  const lines = [...quantities].map(([id, quantity]) => {
    const p = [DEAR, CHEAP].find((x) => x.id === id)!;
    return { product: p, quantity, lineTotalBells: p.priceBells * quantity };
  });
  return { lines, itemCount: lines.reduce((n, l) => n + l.quantity, 0), totalBells: lines.reduce((n, l) => n + l.lineTotalBells, 0) };
};
const savings = (): Savings => {
  const q = quantities.get(DEAR.id);
  const total = cartBody().totalBells;
  const suggestions = q
    ? [{ replaces: { product: DEAR, quantity: q }, product: CHEAP, quantity: q, savingBells: 90 * q, reason: 'Même produit, autre marque.', source: 'catalog' as const }]
    : [];
  return { budgetBells: budget, totalBells: total, remainingBells: budget === null ? null : budget - total, suggestions, fitsWithAll: budget === null ? null : total - 90 * (q ?? 0) <= budget };
};

beforeEach(() => {
  quantities = new Map([[DEAR.id, 2]]);
  budget = null;
  requested = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requested.push({ url, method, body });
      if (url === '/api/auth/me') return json({ account: { id: 'V-0042', role: 'villager' } });
      if (url === '/api/cart') return json(cartBody());
      if (url === '/api/me/budget' && method === 'GET') return json({ budgetBells: budget });
      if (url === '/api/me/budget' && method === 'PUT') {
        budget = body.budgetBells;
        return json({ budgetBells: budget });
      }
      if (url === '/api/cart/savings') return json(savings());
      if (url === '/api/cart/replace') {
        const q = quantities.get(body.from)!;
        quantities.delete(body.from);
        quantities.set(body.to, q);
        return json({ cart: cartBody(), quantity: q });
      }
      return json({}, 404);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(track).mockClear();
  vi.mocked(trackFeature).mockClear();
});

const renderCart = () =>
  render(
    <MemoryRouter initialEntries={['/panier']}>
      <App />
    </MemoryRouter>,
  );

describe('aide au budget', () => {
  it('fixe un budget : erreur claire si la valeur est absurde, puis ce qu’il reste, aussi dans le récapitulatif', async () => {
    const user = userEvent.setup();
    renderCart();
    const section = await screen.findByRole('region', { name: 'Mon budget' });
    await user.click(within(section).getByRole('button', { name: 'Fixer un budget' }));
    const input = within(section).getByLabelText('Budget pour mes courses, en clochettes');
    expect(input).toHaveFocus();
    expect(input).toHaveAccessibleDescription(/jamais envoyé au service de recommandation/);

    await user.type(input, 'beaucoup');
    await user.click(within(section).getByRole('button', { name: 'Enregistrer le budget' }));
    expect(within(section).getByRole('alert')).toHaveTextContent('Indiquez un nombre entier de clochettes, au moins 50.');

    await user.clear(input);
    await user.type(input, '500');
    await user.click(within(section).getByRole('button', { name: 'Enregistrer le budget' }));
    expect(await within(section).findByText('Il vous reste 154 clochettes sur 500 clochettes.')).toBeInTheDocument();
    expect(requested).toContainEqual({ url: '/api/me/budget', method: 'PUT', body: { budgetBells: 500 } });
    expect(screen.getByText(/Budget enregistré : 500 clochettes/)).toBeInTheDocument();
    expect(within(screen.getByRole('complementary', { name: 'Récapitulatif' })).getByText(/Il vous reste 154 clochettes/)).toBeInTheDocument();
    expect(trackFeature).toHaveBeenCalledWith('budget_set');
  });

  it('budget dépassé : propose un produit moins cher avec sa raison, et le remplace d’un clic', async () => {
    budget = 200;
    const user = userEvent.setup();
    renderCart();
    const section = await screen.findByRole('region', { name: 'Mon budget' });
    expect(await within(section).findByText(/Budget dépassé de 146 clochettes/)).toBeInTheDocument();
    expect(within(screen.getByRole('complementary', { name: 'Récapitulatif' })).getByRole('link', { name: 'Voir les produits moins chers' })).toHaveAttribute('href', '#budget');

    expect(await within(section).findByRole('heading', { name: 'Pour rester dans votre budget' })).toBeInTheDocument();
    expect(within(section).getByText('180 clochettes de moins.')).toBeInTheDocument();
    expect(within(section).getByText('Même produit, autre marque.')).toBeInTheDocument();
    expect(within(section).getByText('Avec ces remplacements, votre panier rentre dans votre budget.')).toBeInTheDocument();

    await user.click(within(section).getByRole('button', { name: 'Remplacer Baguette 1 piece de Coral Bay Gourmet par Baguette 1 piece de Flowshopper Basics' }));
    await waitFor(() => expect(requested).toContainEqual({ url: '/api/cart/replace', method: 'POST', body: { from: 'FS-0001', to: 'FS-0002' } }));
    expect(await within(section).findByText('Il vous reste 34 clochettes sur 200 clochettes.')).toBeInTheDocument();
    expect(track).toHaveBeenCalledWith('cart_item_removed', { product_id: 'FS-0001', quantity: 2 });
    expect(track).toHaveBeenCalledWith('cart_item_added', { product_id: 'FS-0002', quantity: 2, source: 'cart' });
    expect(trackFeature).toHaveBeenCalledWith('budget_replace');
    expect(screen.getByText(/Baguette 1 piece remplacé par Baguette 1 piece\. 2 articles dans le panier\./)).toBeInTheDocument();
  });

  it('sans dépassement, les produits moins chers s’affichent seulement à la demande', async () => {
    const user = userEvent.setup();
    renderCart();
    const section = await screen.findByRole('region', { name: 'Mon budget' });
    expect(within(section).queryByRole('heading', { name: /moins chers/ })).not.toBeInTheDocument();
    expect(requested.some((r) => r.url === '/api/cart/savings')).toBe(false);
    await user.click(within(section).getByRole('button', { name: 'Trouver des produits moins chers' }));
    expect(await within(section).findByRole('heading', { name: 'Produits équivalents moins chers' })).toBeInTheDocument();
    expect(await within(section).findByText('180 clochettes de moins.')).toBeInTheDocument();
  });
});
