import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { browser } from '../src/lib/api';
import type { Cart, Product } from '../src/lib/types';

vi.mock('../src/lib/tracking', () => ({
  track: vi.fn(),
  trackFeature: vi.fn(),
  setTrackingUser: vi.fn(),
  setTrackingConsent: vi.fn(),
  getSessionId: () => 'onglet-test',
}));
import { track } from '../src/lib/tracking';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const product = (over: Partial<Product> = {}): Product => ({
  id: 'FS-0001', name: 'Coral Bay Gourmet Baguette 1 piece', brand: 'Coral Bay Gourmet', category: 'Food', subcategory: 'Bakery',
  description: '', size: 1, unit: 'piece', priceBells: 173, unitPriceBells: 173, unitPriceBasis: 'per piece', labels: [],
  allergens: ['gluten'], stock: 3, nutriscore: 'C', imageUrl: null,
  nutrition: { energyKcal: null, fatG: null, saturatedFatG: null, sugarsG: null, saltG: null, proteinG: null, fiberG: null },
  ...over,
});

const PRODUCTS = [product(), product({ id: 'FS-0002', name: 'Coral Bay Gourmet Brioche', stock: 0 })];

let account: { id: string; role: string } | null;
let quantities: Map<string, number>;
let fetchMock: ReturnType<typeof vi.fn>;
let checkout: () => Promise<Response>;

const cartBody = (): Cart => {
  const lines = [...quantities].map(([id, quantity]) => {
    const p = PRODUCTS.find((x) => x.id === id)!;
    return { product: p, quantity, lineTotalBells: p.priceBells * quantity };
  });
  return { lines, itemCount: lines.reduce((n, l) => n + l.quantity, 0), totalBells: lines.reduce((n, l) => n + l.lineTotalBells, 0) };
};

beforeEach(() => {
  account = { id: 'V-0042', role: 'villager' };
  quantities = new Map();
  checkout = () => json({ paymentId: 'P-1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' }, 201);
  fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url === '/api/auth/me') return account ? json({ account }) : json({}, 401);
    if (url === '/api/cart' && method === 'GET') return json(cartBody());
    if (url === '/api/cart' && method === 'DELETE') {
      quantities.clear();
      return json(cartBody());
    }
    if (url === '/api/cart/items' && method === 'POST') {
      const next = (quantities.get(body.productId) ?? 0) + body.quantity;
      if (next > 3) return json({ error: 'not_enough_stock', message: 'Il ne reste que 3 exemplaire(s) de ce produit.', available: 3 }, 409);
      quantities.set(body.productId, next);
      return json(cartBody());
    }
    if (url.startsWith('/api/cart/items/') && method === 'PUT') {
      const id = decodeURIComponent(url.split('/').pop()!);
      if (body.quantity === 0) quantities.delete(id);
      else quantities.set(id, body.quantity);
      return json(cartBody());
    }
    if (url === '/api/checkout' && method === 'POST') return checkout();
    if (url.startsWith('/api/categories')) return json([]);
    if (url.startsWith('/api/products?')) return json({ total: 2, items: PRODUCTS });
    if (url === '/api/products/FS-0001') return json(PRODUCTS[0]);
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

describe('ajout au panier', () => {
  it('ajoute depuis le catalogue, met à jour le compteur et l’annonce', async () => {
    const user = userEvent.setup();
    renderAt('/');
    const cartLink = await screen.findByRole('link', { name: 'Panier 0 article' });
    await user.click(await screen.findByRole('button', { name: 'Ajouter au panier : Coral Bay Gourmet Baguette 1 piece' }));
    await waitFor(() => expect(cartLink).toHaveAccessibleName('Panier 1 article'));
    expect(screen.getAllByRole('status').some((el) => el.textContent === 'Baguette 1 piece ajouté au panier. 1 article dans le panier.')).toBe(true);
    expect(track).toHaveBeenCalledWith('cart_item_added', { product_id: 'FS-0001', quantity: 1, source: 'catalog' });
    expect(screen.getByText('1 dans le panier')).toBeInTheDocument();
  });

  it('désactive l’ajout d’un produit en rupture', async () => {
    renderAt('/');
    expect(await screen.findByRole('button', { name: 'Indisponible' })).toBeDisabled();
  });

  it('affiche le refus du serveur quand le stock ne suffit pas', async () => {
    const user = userEvent.setup();
    quantities.set('FS-0001', 3);
    renderAt('/');
    await user.click(await screen.findByRole('button', { name: /^Ajouter au panier : Coral Bay Gourmet Baguette/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Il ne reste que 3 exemplaire(s)');
  });

  it('n’affiche pas de bouton dans le catalogue pour un visiteur, mais un lien de connexion sur la fiche', async () => {
    account = null;
    const { unmount } = renderAt('/');
    expect(await screen.findByRole('link', { name: /Baguette 1 piece/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Ajouter au panier/ })).not.toBeInTheDocument();
    unmount();
    renderAt('/produit/FS-0001');
    expect(await screen.findByRole('link', { name: 'Se connecter pour acheter' })).toHaveAttribute('href', '/connexion');
  });
});

describe('page panier', () => {
  it('change la quantité, retire un produit et vide le panier', async () => {
    const user = userEvent.setup();
    quantities.set('FS-0001', 1);
    renderAt('/panier');
    const list = await screen.findByRole('list', { name: 'Produits du panier' });
    expect(within(list).getByText('1')).toBeInTheDocument();
    expect(screen.getByText('173 clochettes', { selector: 'strong' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ajouter un Baguette 1 piece' }));
    await waitFor(() => expect(screen.getByText('346 clochettes', { selector: 'strong' })).toBeInTheDocument());
    expect(track).toHaveBeenCalledWith('cart_item_added', { product_id: 'FS-0001', quantity: 1, source: 'cart' });

    await user.click(screen.getByRole('button', { name: 'Ajouter un Baguette 1 piece' }));
    expect(await screen.findByText('Plus que 3 en stock.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ajouter un Baguette 1 piece' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Retirer un Baguette 1 piece' }));
    await waitFor(() => expect(track).toHaveBeenCalledWith('cart_item_removed', { product_id: 'FS-0001', quantity: 1 }));

    await user.click(screen.getByRole('button', { name: 'Retirer Baguette 1 piece' }));
    expect(await screen.findByText('Votre panier est vide.')).toBeInTheDocument();
  });

  it('vide le panier en une fois', async () => {
    const user = userEvent.setup();
    quantities.set('FS-0001', 2);
    renderAt('/panier');
    await user.click(await screen.findByRole('button', { name: 'Vider le panier' }));
    expect(await screen.findByText('Votre panier est vide.')).toBeInTheDocument();
    expect(screen.getAllByRole('status').some((el) => el.textContent === 'Panier vidé.')).toBe(true);
  });

  it('« Payer » ouvre la page de paiement Stripe avec la session de l’onglet', async () => {
    const goTo = vi.spyOn(browser, 'goTo').mockImplementation(() => undefined);
    quantities.set('FS-0001', 2);
    renderAt('/panier');
    const pay = await screen.findByRole('button', { name: 'Payer 346 clochettes' });
    expect(pay).toHaveAccessibleDescription(/mode test : aucune vraie carte n’est débitée/);
    await userEvent.click(pay);
    await waitFor(() => expect(goTo).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1'));
    const call = fetchMock.mock.calls.find(([u]) => u === '/api/checkout')!;
    expect(JSON.parse(String(call[1].body))).toEqual({ session_id: 'onglet-test' });
    goTo.mockRestore();
  });

  it('affiche le refus du serveur et laisse réessayer', async () => {
    const goTo = vi.spyOn(browser, 'goTo').mockImplementation(() => undefined);
    checkout = () =>
      json({ error: 'not_enough_stock', message: 'Stock insuffisant : Baguette (plus que 1). Modifiez votre panier avant de payer.' }, 409);
    quantities.set('FS-0001', 2);
    renderAt('/panier');
    await userEvent.click(await screen.findByRole('button', { name: /^Payer/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Stock insuffisant : Baguette (plus que 1).');
    expect(screen.getByRole('button', { name: /^Payer/ })).toBeEnabled();
    expect(goTo).not.toHaveBeenCalled();
    goTo.mockRestore();
  });

  it('invite à se connecter, et refuse le panier à l’équipe de Nook', async () => {
    account = null;
    const { unmount } = renderAt('/panier');
    expect(await screen.findByText('Connectez-vous pour remplir votre panier.')).toBeInTheDocument();
    unmount();
    account = { id: 'S-0001', role: 'staff' };
    renderAt('/panier');
    expect(await screen.findByText('Le panier est réservé aux villageois.')).toBeInTheDocument();
  });
});
