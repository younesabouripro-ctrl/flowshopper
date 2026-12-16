import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import type { Cart, Product, SharedCart } from '../src/lib/types';
import { FakeWebSocket } from './fake-websocket';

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

let me: string;
let shared: SharedCart | null;
let lines: Cart['lines'];
let requested: { url: string; method: string; body: unknown }[];

const cart = (): Cart => ({ lines, itemCount: lines.reduce((n, l) => n + l.quantity, 0), totalBells: lines.reduce((n, l) => n + l.lineTotalBells, 0) });

beforeEach(() => {
  me = 'V-0043';
  shared = null;
  lines = [{ product: product(), quantity: 1, lineTotalBells: 173, addedBy: null }];
  requested = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requested.push({ url, method, body });
      if (url === '/api/auth/me') return json({ account: { id: me, role: 'villager' } });
      if (url === '/api/cart') return json(cart());
      if (url === '/api/me/budget') return json({ budgetBells: null });
      if (url === '/api/shared-cart' && method === 'GET') return json({ shared });
      if (url === '/api/shared-cart' && method === 'POST') {
        shared = { code: 'K7PX2M', owner: me, members: [], role: 'owner' };
        return json({ shared });
      }
      if (url === '/api/shared-cart/join') {
        if (body.code !== 'K7PX2M') return json({ error: 'unknown_code', message: 'Aucun panier partagé avec ce code. Vérifiez les 6 caractères.' }, 404);
        shared = { code: 'K7PX2M', owner: 'V-0042', members: [me], role: 'member' };
        lines = [
          { product: product(), quantity: 2, lineTotalBells: 346, addedBy: null },
          { product: product({ id: 'FS-0002', name: 'Coral Bay Gourmet Brioche loaf 400 g' }), quantity: 1, lineTotalBells: 173, addedBy: me },
        ];
        return json({ shared });
      }
      if (url === '/api/shared-cart/leave') {
        shared = null;
        return json({ shared: null });
      }
      return json({}, 404);
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const renderCart = () =>
  render(
    <MemoryRouter initialEntries={['/panier']}>
      <App />
    </MemoryRouter>,
  );

async function connected() {
  await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
  const ws = FakeWebSocket.last();
  act(() => ws.open());
  return ws;
}

describe('panier partagé', () => {
  it('partager : le code s’affiche, épelé pour les lecteurs d’écran', async () => {
    const user = userEvent.setup();
    renderCart();
    const panel = await screen.findByRole('region', { name: 'Panier partagé' });
    await user.click(within(panel).getByRole('button', { name: 'Partager ce panier' }));
    expect(await within(panel).findByText('K 7 P X 2 M')).toBeInTheDocument();
    expect(within(panel).getByText('Personne ne l’a encore rejoint.')).toBeInTheDocument();
    expect(screen.getByText('Panier partagé. Code à donner : K 7 P X 2 M.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Payer/ })).toBeInTheDocument(); // le créateur paie
  });

  it('rejoindre : erreur claire, puis le panier du créateur, qui ajoute quoi, et pas de bouton « Payer »', async () => {
    const user = userEvent.setup();
    renderCart();
    const panel = await screen.findByRole('region', { name: 'Panier partagé' });
    await user.click(within(panel).getByRole('button', { name: 'Rejoindre un panier partagé' }));
    const input = within(panel).getByLabelText('Code du panier partagé');
    expect(input).toHaveFocus();

    await user.type(input, 'abc');
    await user.click(within(panel).getByRole('button', { name: 'Rejoindre' }));
    expect(within(panel).getByRole('alert')).toHaveTextContent('Le code fait 6 caractères');
    await user.clear(input);
    await user.type(input, 'zzzzzz');
    await user.click(within(panel).getByRole('button', { name: 'Rejoindre' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Aucun panier partagé avec ce code.');

    await user.clear(input);
    await user.type(input, 'k7px2m');
    await user.click(within(panel).getByRole('button', { name: 'Rejoindre' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Panier partagé de V-0042' })).toBeInTheDocument();
    expect(requested).toContainEqual({ url: '/api/shared-cart/join', method: 'POST', body: { code: 'K7PX2M' } });
    expect(await screen.findByText('Ajouté par vous')).toBeInTheDocument();
    expect(screen.getByText('Ajouté par V-0042')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Payer/ })).not.toBeInTheDocument();
    expect(screen.getByText(/V-0042 paiera ce panier partagé/)).toBeInTheDocument();
  });

  it('les changements des autres membres arrivent en direct et sont annoncés', async () => {
    shared = { code: 'K7PX2M', owner: 'V-0042', members: [me], role: 'member' };
    renderCart();
    await screen.findByRole('heading', { level: 1, name: 'Panier partagé de V-0042' });
    const ws = await connected();

    lines = [...lines, { product: product({ id: 'FS-0003', name: 'Coral Bay Gourmet Rusks 300 g' }), quantity: 1, lineTotalBells: 173, addedBy: 'V-0044' }];
    act(() => ws.receive('cart:updated', { by: 'V-0044', change: 'items' }));
    expect(await screen.findByText('Ajouté par V-0044')).toBeInTheDocument();
    expect(screen.getByText('V-0044 a modifié le panier partagé. 2 articles dans le panier.')).toBeInTheDocument();

    shared = { ...shared, members: [me, 'V-0045'] };
    act(() => ws.receive('cart:updated', { by: 'V-0045', change: 'members' }));
    expect(await screen.findByText('V-0045 a rejoint le panier partagé.')).toBeInTheDocument();
  });
});
