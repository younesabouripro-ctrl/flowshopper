import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { MAX_RETRY_MS, retryDelay } from '../src/lib/live';
import { FakeWebSocket } from './fake-websocket';

vi.mock('../src/lib/tracking', () => ({ track: vi.fn(), trackFeature: vi.fn(), setTrackingUser: vi.fn(), setTrackingConsent: vi.fn() }));

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const product = (id: string, stock: number) => ({
  id,
  name: `Coral Bay Gourmet Produit ${id}`,
  brand: 'Coral Bay Gourmet',
  category: 'Food',
  subcategory: 'Bakery',
  description: 'Un produit de test.',
  size: 1,
  unit: 'piece',
  priceBells: 300,
  unitPriceBells: 300,
  unitPriceBasis: 'per piece',
  labels: [],
  allergens: [],
  stock,
  nutrition: { energyKcal: 100, fatG: 1, saturatedFatG: 0, sugarsG: 1, saltG: 0, proteinG: 1, fiberG: null },
  nutriscore: 'B',
});

let account: { id: string; role: string; staffRole?: string } | null;
let requested: string[];

beforeEach(() => {
  account = { id: 'V-0042', role: 'villager' };
  requested = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      requested.push(url);
      if (url === '/api/auth/me') return account ? json({ account }) : json({}, 401);
      if (url === '/api/me/consents') return json({ decided: true, personalization: true, analytics: true, version: '2026-12-02' });
      if (url === '/api/cart') return json({ lines: [], itemCount: 0, totalBells: 0 });
      if (url.startsWith('/api/recommendations/')) {
        const feature = url.split('/')[3].split('?')[0];
        const reason = feature === 'buy_again' ? 'Vous en achetez souvent.' : `Raison ${feature}.`;
        return json({ feature, fallback: false, items: [{ product: product(feature === 'buy_again' ? 'FS-0002' : 'FS-0003', 5), reason }] });
      }
      if (url.startsWith('/api/products/FS-0001')) return json(product('FS-0001', 3));
      if (url.startsWith('/api/products?')) return json({ total: 1, items: [product('FS-0001', 3)] });
      if (url.startsWith('/api/categories')) return json([]);
      if (url.startsWith('/api/admin/flow')) {
        return json({
          totals: { received: 0, sent: 0, pending: 0, rejectedByService: 0, rejectedBySite: 0 },
          byType: [],
          hourly: [],
          siteRejections: [],
          serviceRejections: [],
          waiting: { preferences: 0, erasures: 0 },
        });
      }
      return json({}, 404);
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
const count = (prefix: string) => requested.filter((u) => u.startsWith(prefix)).length;
const socket = async () => {
  await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
  return FakeWebSocket.last();
};

describe('temps réel', () => {
  it('attend de plus en plus longtemps avant de réessayer, jusqu’à 30 s', () => {
    const mid = () => 0.5; // sans hasard
    expect([0, 1, 2, 3].map((n) => retryDelay(n, mid))).toEqual([1000, 2000, 4000, 8000]);
    expect(retryDelay(10, mid)).toBe(MAX_RETRY_MS);
  });

  it('recharge les suggestions périmées, et ignore celles des autres blocs', async () => {
    renderAt('/');
    expect(await screen.findByText('Vous en achetez souvent.', {}, { timeout: 3000 })).toBeInTheDocument();
    const ws = await socket();
    act(() => ws.open());
    const before = count('/api/recommendations/buy_again');

    act(() => ws.receive('recommendations:stale', { features: ['buy_again'] }));
    await waitFor(() => expect(count('/api/recommendations/buy_again')).toBe(before + 1));
    act(() => ws.receive('recommendations:stale', { features: ['similar'] }));
    await new Promise((r) => setTimeout(r, 50));
    expect(count('/api/recommendations/buy_again')).toBe(before + 1);
  });

  it('se reconnecte tout seul après une coupure, puis recharge ce qui est affiché', async () => {
    renderAt('/');
    await screen.findByText('Vous en achetez souvent.', {}, { timeout: 3000 });
    const first = await socket();
    act(() => first.open());
    const before = count('/api/recommendations/buy_again');

    vi.useFakeTimers();
    act(() => first.drop());
    expect(FakeWebSocket.instances).toHaveLength(1);
    act(() => vi.advanceTimersByTime(1300)); // premier essai après environ 1 s
    expect(FakeWebSocket.instances).toHaveLength(2);
    act(() => FakeWebSocket.last().drop());
    act(() => vi.advanceTimersByTime(1300));
    expect(FakeWebSocket.instances).toHaveLength(2); // le deuxième essai attend environ 2 s
    act(() => vi.advanceTimersByTime(1300));
    expect(FakeWebSocket.instances).toHaveLength(3);
    vi.useRealTimers();

    act(() => FakeWebSocket.last().open());
    await waitFor(() => expect(count('/api/recommendations/buy_again')).toBe(before + 1));
  });

  it('met à jour le stock d’une fiche sans recharger, et l’annonce', async () => {
    renderAt('/produit/FS-0001');
    expect(await screen.findByRole('heading', { level: 1, name: /Produit FS-0001/ })).toBeInTheDocument();
    const ws = await socket();
    act(() => ws.open());
    act(() => ws.receive('stock:updated', { product_id: 'FS-0001', stock: 0 }));
    expect(await screen.findByText('Ce produit vient de passer en rupture de stock.')).toBeInTheDocument();
    act(() => ws.receive('stock:updated', { product_id: 'FS-0999', stock: 0 }));
    expect(screen.getByText('Ce produit vient de passer en rupture de stock.')).toBeInTheDocument();
  });

  it('rafraîchit la vue ouverte du back-office et montre l’état de la connexion', async () => {
    account = { id: 'S-0001', role: 'staff', staffRole: 'manager' };
    renderAt('/equipe/flux');
    await screen.findByRole('heading', { level: 1, name: 'Flux de données' });
    const ws = await socket();
    expect(screen.getByText('Connexion…')).toBeInTheDocument();
    act(() => ws.open());
    expect(await screen.findByText('En direct')).toBeInTheDocument();
    await waitFor(() => expect(count('/api/admin/flow')).toBe(1));

    act(() => ws.receive('backoffice:updated', { views: ['flow'] }));
    await waitFor(() => expect(count('/api/admin/flow')).toBe(2));
    expect(await screen.findByText(/^Données mises à jour en direct à/)).toBeInTheDocument();
    act(() => ws.receive('backoffice:updated', { views: ['sales'] })); // une autre vue : rien à recharger
    await new Promise((r) => setTimeout(r, 50));
    expect(count('/api/admin/flow')).toBe(2);

    act(() => ws.drop());
    expect(await screen.findByText('Hors ligne, reconnexion…')).toBeInTheDocument();
  });
});
