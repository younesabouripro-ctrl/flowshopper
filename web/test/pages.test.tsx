import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import type { Product } from '../src/lib/types';

vi.mock('../src/lib/tracking', () => ({ track: vi.fn(), trackFeature: vi.fn(), setTrackingUser: vi.fn(), setTrackingConsent: vi.fn() }));
import { track } from '../src/lib/tracking';

const product = (over: Partial<Product> = {}): Product => ({
  id: 'FS-0001',
  name: 'Coral Bay Gourmet Baguette 1 piece',
  brand: 'Coral Bay Gourmet',
  category: 'Food',
  subcategory: 'Bakery',
  description: 'Une longue baguette dorée.',
  size: 1,
  unit: 'piece',
  priceBells: 173,
  unitPriceBells: 173,
  unitPriceBasis: 'per piece',
  labels: ['vegan'],
  allergens: ['gluten'],
  stock: 59,
  nutrition: { energyKcal: 288, fatG: 1.5, saturatedFatG: 0.5, sugarsG: 2.4, saltG: 1.3, proteinG: 8.4, fiberG: null },
  nutriscore: 'C',
  ...over,
});

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/api/categories')) return json([{ name: 'Food', count: 571, subcategories: [] }]);
    if (url.startsWith('/api/products/FS-0001')) return json(product());
    if (url.startsWith('/api/products/FS-0404')) return json({ error: 'product_not_found', message: 'absent' }, 404);
    if (url.startsWith('/api/products/FS-0900')) return json(product({ id: 'FS-0900', allergens: null, nutriscore: null, labels: [] }));
    if (url.startsWith('/api/products?')) {
      const q = new URL(url, 'http://x').searchParams.get('q');
      if (q === 'rien') return json({ total: 0, items: [] });
      if (q === 'panne') return json({ message: 'serveur indisponible' }, 500);
      return json({ total: 30, items: [product(), product({ id: 'FS-0002', name: 'Brioche', stock: 0, nutriscore: null })] });
    }
    return json({}, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(track).mockClear();
});

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

describe('catalogue', () => {
  it('affiche les produits, leur prix et la pagination', async () => {
    renderAt('/');
    expect(await screen.findByRole('link', { name: /Baguette/ })).toBeInTheDocument();
    // Le prix est sur une étiquette : le montant et « clochettes » sont dans deux éléments.
    expect(screen.getAllByText((_, el) => el?.classList.contains('price') === true && el.textContent === '173 clochettes').length).toBeGreaterThan(0);
    expect(screen.getByText('Rupture de stock')).toBeInTheDocument();
    expect(screen.getByText(/30 produits, page 1 sur 2/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Page précédente' })).toBeDisabled();
    expect(await screen.findByRole('option', { name: /Alimentation/ })).toBeInTheDocument();
  });

  it('recherche au clavier et envoie un événement de recherche', async () => {
    const user = userEvent.setup();
    renderAt('/');
    await screen.findByRole('link', { name: /Baguette/ });
    await user.type(screen.getByLabelText('Rechercher un produit'), 'rien{Enter}');
    expect(await screen.findByText('Aucun produit ne correspond à votre recherche.')).toBeInTheDocument();
    await waitFor(() => expect(track).toHaveBeenCalledWith('search_performed', { query: 'rien', result_count: 0 }));
  });

  it('change de rayon et de page', async () => {
    const user = userEvent.setup();
    renderAt('/');
    await screen.findByRole('option', { name: /Alimentation/ });
    await user.selectOptions(screen.getByLabelText('Rayon'), 'Food');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('category=Food'), expect.anything()));
    await user.click(await screen.findByRole('button', { name: 'Page suivante' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('offset=24'), expect.anything()));
  });

  it('affiche une erreur claire et permet de réessayer', async () => {
    const user = userEvent.setup();
    renderAt('/?q=panne');
    expect(await screen.findByRole('alert')).toHaveTextContent('serveur indisponible');
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('q=panne'))).toHaveLength(2));
  });
});

describe('page produit', () => {
  it('affiche le détail et enregistre une seule vue', async () => {
    renderAt('/produit/FS-0001');
    expect(await screen.findByRole('heading', { level: 1, name: /Baguette/ })).toBeInTheDocument();
    expect(screen.getByText('Contient : gluten')).toBeInTheDocument();
    expect(screen.getByRole('table')).toHaveTextContent('288 kcal');
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('product_viewed', { product_id: 'FS-0001' });
  });

  it('signale des allergènes non renseignés', async () => {
    renderAt('/produit/FS-0900');
    expect(await screen.findByText(/Allergènes non renseignés/)).toBeInTheDocument();
    expect(screen.getByText('Nutri-Score non renseigné')).toBeInTheDocument();
  });

  it('affiche un message si le produit n’existe pas', async () => {
    renderAt('/produit/FS-0404');
    expect(await screen.findByRole('alert')).toHaveTextContent('Ce produit n’existe pas.');
    expect(track).not.toHaveBeenCalled();
  });

  it('affiche une page introuvable', () => {
    renderAt('/nulle-part');
    expect(screen.getByRole('heading', { name: 'Page introuvable' })).toBeInTheDocument();
  });
});
