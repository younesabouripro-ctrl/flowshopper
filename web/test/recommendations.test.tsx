import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import type { Product, Recommendations } from '../src/lib/types';

vi.mock('../src/lib/tracking', () => ({ track: vi.fn(), trackFeature: vi.fn(), setTrackingUser: vi.fn(), setTrackingConsent: vi.fn() }));
import { track } from '../src/lib/tracking';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const product = (id: string, name: string, stock = 12): Product => ({
  id, name, brand: 'Coral Bay Gourmet', category: 'Food', subcategory: 'Bakery', description: '', size: 1, unit: 'piece',
  priceBells: 173, unitPriceBells: 173, unitPriceBasis: 'per piece', labels: [], allergens: [], stock, nutriscore: 'C', imageUrl: null,
  nutrition: { energyKcal: null, fatG: null, saturatedFatG: null, sugarsG: null, saltG: null, proteinG: null, fiberG: null },
});

const BAGUETTE = product('FS-0001', 'Coral Bay Gourmet Baguette 1 piece');
const BRIOCHE = product('FS-0002', 'Coral Bay Gourmet Brioche loaf 400 g');

let account: { id: string; role: string } | null;
let reco: Partial<Record<string, Recommendations>>;
let requested: string[];
let batches: { productId: string; quantity: number }[][];

beforeEach(() => {
  account = null;
  requested = [];
  batches = [];
  reco = {};
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/cart/items/batch') {
        batches.push(JSON.parse(String(init?.body)).items);
        return json({
          cart: { lines: [], itemCount: 1, totalBells: 173 },
          added: [{ productId: 'FS-0001', quantity: 1 }],
          skipped: [{ productId: 'FS-0002', code: 'out_of_stock', message: 'Rupture' }],
        });
      }
      if (url === '/api/products/FS-0009') return json(product('FS-0009', 'Coral Bay Gourmet Croissant 1 piece', 0));
      if (url.startsWith('/api/products?q=')) return json({ total: 1, items: [BAGUETTE], reranked: true });
      if (url === '/api/auth/me') return account ? json({ account }) : json({}, 401);
      if (url === '/api/cart') return json({ lines: [], itemCount: 0, totalBells: 0 });
      if (url.startsWith('/api/recommendations/')) {
        requested.push(url);
        const feature = url.split('?')[0].split('/').pop()!;
        return json(reco[feature] ?? { feature, fallback: false, items: [] });
      }
      if (url.startsWith('/api/categories')) return json([]);
      if (url.startsWith('/api/products?')) return json({ total: 0, items: [] });
      if (url === '/api/products/FS-0001') return json(BAGUETTE);
      return json({}, 404);
    }),
  );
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

describe('recommandations', () => {
  it('montre « Populaire sur l’île » au visiteur, avec la raison de chaque produit', async () => {
    reco.popular = { feature: 'popular', fallback: false, items: [{ product: BAGUETTE, reason: 'Acheté par 412 villageois.' }] };
    renderAt('/');
    const block = await screen.findByRole('region', { name: 'Populaire sur l’île' });
    expect(within(block).getByRole('link', { name: 'Baguette 1 piece' })).toHaveAttribute('href', '/produit/FS-0001');
    expect(within(block).getByText('Acheté par 412 villageois.')).toBeInTheDocument();
    expect(track).toHaveBeenCalledWith('recommendation_shown', { feature: 'popular', product_ids: ['FS-0001'] });
  });

  it('montre « N’oubliez pas… » puis « Sélectionnés pour vous » au villageois', async () => {
    account = { id: 'V-0042', role: 'villager' };
    reco.buy_again = { feature: 'buy_again', fallback: false, items: [{ product: BAGUETTE, reason: 'Vous l’achetez environ tous les 9 jours.' }] };
    reco.picked_for_you = { feature: 'picked_for_you', fallback: false, items: [{ product: BRIOCHE, reason: 'Populaire dans vos rayons.' }] };
    renderAt('/');
    const regions = await screen.findAllByRole('region', { name: /N’oubliez pas…|Sélectionnés pour vous/ });
    expect(regions.map((r) => within(r).getByRole('heading', { level: 2 }).textContent)).toEqual([
      'N’oubliez pas…',
      'Sélectionnés pour vous',
    ]);
    expect(screen.queryByRole('region', { name: 'Populaire sur l’île' })).not.toBeInTheDocument();
  });

  it('montre un seul bloc « Pour bien commencer » à un nouveau villageois', async () => {
    account = { id: 'V-1001', role: 'villager' };
    const start = { feature: 'cold_start' as const, fallback: true, items: [{ product: BRIOCHE, reason: 'Dans votre rayon préféré.' }] };
    reco.buy_again = start;
    reco.picked_for_you = start;
    renderAt('/');
    expect(await screen.findByRole('region', { name: 'Pour bien commencer' })).toBeInTheDocument();
    await waitFor(() => expect(requested).toHaveLength(2));
    expect(screen.getAllByRole('region', { name: 'Pour bien commencer' })).toHaveLength(1);
  });

  it('retire une suggestion avec « Pas intéressé » et le signale', async () => {
    const user = userEvent.setup();
    reco.popular = {
      feature: 'popular',
      fallback: false,
      items: [
        { product: BAGUETTE, reason: 'Acheté par 412 villageois.' },
        { product: BRIOCHE, reason: 'Acheté par 300 villageois.' },
      ],
    };
    renderAt('/');
    const block = await screen.findByRole('region', { name: 'Populaire sur l’île' });
    await user.click(within(block).getByRole('button', { name: 'Pas intéressé par Brioche loaf 400 g' }));
    expect(screen.queryByText('Acheté par 300 villageois.')).not.toBeInTheDocument();
    expect(within(block).getByRole('status')).toHaveTextContent('Brioche loaf 400 g retiré des suggestions.');
    expect(track).toHaveBeenCalledWith('recommendation_dismissed', { feature: 'popular', product_id: 'FS-0002', position: 2 });
  });

  it('signale le clic sur une suggestion avec sa position', async () => {
    const user = userEvent.setup();
    reco.popular = { feature: 'popular', fallback: false, items: [{ product: BAGUETTE, reason: 'Acheté par 412 villageois.' }] };
    renderAt('/');
    const block = await screen.findByRole('region', { name: 'Populaire sur l’île' });
    await user.click(within(block).getByRole('link', { name: 'Baguette 1 piece' }));
    expect(track).toHaveBeenCalledWith('recommendation_clicked', { feature: 'popular', product_id: 'FS-0001', position: 1 });
  });

  it('n’affiche aucun bloc quand le service ne répond pas : la boutique reste utilisable', async () => {
    reco.popular = { feature: 'popular', fallback: false, items: [], unavailable: 'timeout' };
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1, name: 'Tous les produits' })).toBeInTheDocument();
    await waitFor(() => expect(requested).toHaveLength(1));
    expect(screen.queryByRole('region', { name: 'Populaire sur l’île' })).not.toBeInTheDocument();
  });

  it('propose « Vous aimerez aussi » sur la fiche produit', async () => {
    reco.similar = { feature: 'similar', fallback: false, items: [{ product: BRIOCHE, reason: 'Même rayon, moins cher.' }] };
    renderAt('/produit/FS-0001');
    expect(await screen.findByRole('region', { name: 'Vous aimerez aussi' })).toBeInTheDocument();
    expect(requested[0]).toBe('/api/recommendations/similar?k=4&productId=FS-0001');
  });

  it('remplit le panier avec les produits habituels en un clic, et dit ce qui manque', async () => {
    const user = userEvent.setup();
    account = { id: 'V-0042', role: 'villager' };
    reco.usual = {
      feature: 'usual',
      fallback: false,
      items: [
        { product: BAGUETTE, reason: 'Dans 9 de vos 10 commandes.' },
        { product: BRIOCHE, reason: 'Dans 6 de vos 10 commandes.' },
      ],
    };
    renderAt('/panier');
    const block = await screen.findByRole('region', { name: 'Vos produits habituels' });
    await user.click(within(block).getByRole('button', { name: 'Tout ajouter au panier (2)' }));
    expect(batches[0]).toEqual([{ productId: 'FS-0001', quantity: 1 }, { productId: 'FS-0002', quantity: 1 }]);
    expect(await within(block).findByRole('status')).toHaveTextContent('1 produit ajouté au panier. Indisponible : Brioche loaf 400 g.');
    expect(track).toHaveBeenCalledWith('cart_item_added', { product_id: 'FS-0001', quantity: 1, source: 'usual_basket' });
  });

  it('propose « Remplacer par… » sur la fiche d’un produit en rupture', async () => {
    reco.similar = { feature: 'similar', fallback: false, items: [{ product: BAGUETTE, reason: 'Pour remplacer ce produit : même rayon.' }] };
    renderAt('/produit/FS-0009');
    expect(await screen.findByRole('region', { name: 'Remplacer par…' })).toBeInTheDocument();
    expect(requested[0]).toBe('/api/recommendations/similar?k=4&productId=FS-0009&mode=replace');
  });

  it('indique quand la recherche est triée selon les habitudes du villageois', async () => {
    renderAt('/?q=baguette');
    expect(await screen.findByText('1 produit, page 1 sur 1. Triés selon vos habitudes d’achat.')).toBeInTheDocument();
  });
});
