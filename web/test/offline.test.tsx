import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { OUTBOX_PREFIX } from '../src/lib/offline';
import type { Cart, Product } from '../src/lib/types';

vi.mock('../src/lib/tracking', () => ({
  track: vi.fn(),
  trackFeature: vi.fn(),
  setTrackingUser: vi.fn(),
  setTrackingConsent: vi.fn(),
  getSessionId: () => 'onglet-test',
}));

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const product = (over: Partial<Product> = {}): Product => ({
  id: 'FS-0001', name: 'Coral Bay Gourmet Baguette 1 piece', brand: 'Coral Bay Gourmet', category: 'Food', subcategory: 'Bakery',
  description: '', size: 1, unit: 'piece', priceBells: 173, unitPriceBells: 173, unitPriceBasis: 'per piece', labels: [],
  allergens: ['gluten'], stock: 10, nutriscore: 'C', imageUrl: null,
  nutrition: { energyKcal: null, fatG: null, saturatedFatG: null, sugarsG: null, saltG: null, proteinG: null, fiberG: null },
  ...over,
});
const BAGUETTE = product();

let online: boolean;
let serverLines: Map<string, number>;
let putResponse: (id: string, q: number) => Promise<Response>;
let requested: { url: string; method: string; body: unknown }[];

const cartBody = (): Cart => {
  const lines = [...serverLines].map(([, quantity]) => ({ product: BAGUETTE, quantity, lineTotalBells: BAGUETTE.priceBells * quantity, addedBy: null }));
  return { lines, itemCount: lines.reduce((n, l) => n + l.quantity, 0), totalBells: lines.reduce((n, l) => n + l.lineTotalBells, 0) };
};

function setOnline(value: boolean) {
  online = value;
  act(() => {
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  });
}

beforeEach(() => {
  online = true;
  serverLines = new Map();
  requested = [];
  localStorage.clear();
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
  putResponse = (id, q) => {
    serverLines.set(id, q);
    return json(cartBody());
  };
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requested.push({ url, method, body });
      // Lectures : servies même hors ligne (comme le service worker avec son cache). Écritures : le réseau, donc échec hors ligne.
      if (method !== 'GET' && !online) return Promise.reject(new TypeError('Failed to fetch'));
      if (url === '/api/auth/me') return json({ account: { id: 'V-0042', role: 'villager' } });
      if (url === '/api/auth/logout') return json({ ok: true });
      if (url === '/api/cart') return json(cartBody());
      if (url.startsWith('/api/cart/items/') && method === 'PUT') return putResponse(decodeURIComponent(url.split('/').pop()!), body.quantity);
      if (url === '/api/cart/items') {
        serverLines.set(body.productId, (serverLines.get(body.productId) ?? 0) + body.quantity);
        return json(cartBody());
      }
      if (url.startsWith('/api/products?')) return json({ total: 1, items: [BAGUETTE] });
      if (url.startsWith('/api/categories')) return json([]);
      if (url === '/api/shared-cart') return json({ shared: null });
      if (url === '/api/me/budget') return json({ budgetBells: null });
      return json({}, 404);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  online = true;
});

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

describe('mode hors ligne', () => {
  it('hors ligne : bandeau explicite, ajout au panier gardé et annoncé, envoyé au retour de la connexion', async () => {
    const user = userEvent.setup();
    renderAt('/');
    await screen.findByRole('link', { name: 'Panier 0 article' });
    setOnline(false);
    expect(await screen.findByText(/Vous êtes hors ligne\./)).toBeInTheDocument();
    expect(screen.getByText(/Le paiement demande une connexion\./)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Ajouter au panier/ }));
    expect(await screen.findByRole('link', { name: 'Panier 1 article' })).toBeInTheDocument();
    expect(
      screen.getAllByRole('status').some((el) => el.textContent === 'Baguette 1 piece ajouté au panier, hors ligne, ce sera envoyé au retour de la connexion. 1 article dans le panier.'),
    ).toBe(true);
    expect(JSON.parse(localStorage.getItem(`${OUTBOX_PREFIX}V-0042`)!)).toMatchObject({ 'FS-0001': { quantity: 1 } });
    expect(screen.getByText(/1 changement du panier en attente\./)).toBeInTheDocument();

    setOnline(true);
    await waitFor(() => expect(requested).toContainEqual({ url: '/api/cart/items/FS-0001', method: 'PUT', body: { quantity: 1 } }));
    expect(await screen.findByText('Connexion revenue : 1 changement du panier envoyé. 1 article dans le panier.')).toBeInTheDocument();
    expect(screen.getByText('Connexion revenue.')).toBeInTheDocument();
    expect(localStorage.getItem(`${OUTBOX_PREFIX}V-0042`)).toBeNull();
  });

  it('un changement refusé au retour (stock) est expliqué, les autres partent', async () => {
    serverLines.set('FS-0001', 1);
    const user = userEvent.setup();
    renderAt('/panier');
    await screen.findByRole('heading', { level: 1, name: 'Mon panier' });
    setOnline(false);
    await user.click(screen.getByRole('button', { name: 'Ajouter un Baguette 1 piece' }));
    expect(await screen.findByText('2', { selector: '.stepper-value' })).toBeInTheDocument();
    const pay = screen.getByRole('button', { name: /^Payer/ });
    expect(pay).toBeDisabled();
    expect(pay).toHaveAccessibleDescription('Hors ligne : le paiement reviendra avec la connexion (il passe par Stripe).');

    putResponse = () => json({ error: 'not_enough_stock', message: 'Il ne reste que 1 exemplaire(s) de ce produit.' }, 409);
    setOnline(true);
    expect(
      await screen.findByText('Connexion revenue : 1 changement du panier envoyé. Pas pris en compte : Baguette 1 piece : Il ne reste que 1 exemplaire(s) de ce produit..'),
    ).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Produits du panier' })).getByText('1', { selector: '.stepper-value' })).toBeInTheDocument();
  });

  it('le panier en attente survit à un rechargement de la page', async () => {
    localStorage.setItem(`${OUTBOX_PREFIX}V-0042`, JSON.stringify({ 'FS-0001': { quantity: 3, product: BAGUETTE } }));
    online = false;
    renderAt('/panier');
    expect(await screen.findByRole('link', { name: 'Panier 3 articles' })).toBeInTheDocument();
    expect(screen.getByText('3', { selector: '.stepper-value' })).toBeInTheDocument();
  });

  it('la déconnexion efface le panier en attente de l’appareil', async () => {
    localStorage.setItem(`${OUTBOX_PREFIX}V-0042`, JSON.stringify({ 'FS-0001': { quantity: 1 } }));
    online = false;
    const user = userEvent.setup();
    renderAt('/');
    await user.click(await screen.findByRole('button', { name: 'Se déconnecter' }));
    await waitFor(() => expect(localStorage.getItem(`${OUTBOX_PREFIX}V-0042`)).toBeNull());
  });
});
