import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';

vi.mock('../src/lib/tracking', () => ({ track: vi.fn(), trackFeature: vi.fn(), setTrackingUser: vi.fn(), setTrackingConsent: vi.fn() }));

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const product = (id: string, name: string, units: number, stock = 10) => ({ id, name, brand: 'Coral Bay Gourmet', stock, units, revenue: units * 100 });
const SALES = {
  period: '30',
  from: '2026-10-01',
  to: '2026-10-31',
  totals: { orders: 2342, units: 56250, revenue: 18115591 },
  best: [product('FS-0001', 'Coral Bay Gourmet Romaine lettuce 1 piece', 570), product('FS-0002', 'Coral Bay Gourmet Soy drink 1 L', 546)],
  worst: [product('FS-0003', 'Coral Bay Gourmet Razors pack of 4', 0)],
  lowStockThreshold: 5,
  lowStock: [{ id: 'FS-0004', name: 'Coral Bay Gourmet Cat litter 5 kg', brand: 'Coral Bay Gourmet', stock: 3 }],
  outOfStock: [
    { id: 'FS-0005', name: 'Coral Bay Gourmet Barn eggs pack of 6', brand: 'Coral Bay Gourmet', reportedAt: '2026-12-02T10:00:00Z' },
    { id: 'FS-0006', name: 'Coral Bay Gourmet Ketchup 500 g', brand: 'Coral Bay Gourmet', reportedAt: null },
  ],
  reportedCount: 1,
  payments: {
    counts: { paid: 1, pending: 1, refunded: 1 },
    latest: [
      { id: 'P-1', villager: '3dd979e1', status: 'paid', totalBells: 570, orderId: 'O-024836', failure: null, createdAt: '2026-12-04T15:00:00Z', updatedAt: '2026-12-04T15:00:02Z' },
      { id: 'P-2', villager: null, status: 'refunded', totalBells: 120, orderId: null, failure: 'Plus assez de stock au moment de confirmer : Ketchup.', createdAt: '2026-12-04T14:00:00Z', updatedAt: '2026-12-04T14:00:02Z' },
    ],
  },
};

let account: { id: string; role: string; staffRole?: string } | null;
let requested: string[];

beforeEach(() => {
  account = { id: 'S-0001', role: 'staff', staffRole: 'manager' };
  requested = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      requested.push(url);
      if (url === '/api/auth/me') return account ? json({ account }) : json({}, 401);
      if (url === '/api/me/consents') return json({ decided: true, personalization: false, analytics: false, version: '2026-12-02' });
      if (url.startsWith('/api/admin/sales')) return json({ ...SALES, period: new URL(url, 'http://x').searchParams.get('period') });
      if (url.startsWith('/api/admin/villagers?')) {
        return json({ total: 998, items: [{ pseudonym: '3dd979e1', orders: 37, events: 17, lastActivity: '2026-12-02' }] });
      }
      if (url === '/api/admin/villagers/3dd979e1') {
        return json({
          pseudonym: '3dd979e1',
          account: { onSite: true, since: '2026-12-02T10:00:00Z' },
          orders: { count: 37, latest: [{ id: 'O-1', date: '2026-10-27', products: 30, amount: 13594 }], topProducts: [{ id: 'FS-0001', name: 'Pineapple 1 piece', units: 57, orders: 35 }] },
          events: {
            total: 2,
            byType: [{ type: 'search_performed', sent: 1, pending: 0, refused: 0, site: 0 }],
            latest: [{ type: 'search_performed', occurred_at: '2026-12-02T10:00:00Z', session_id: 's', user_id: 'pseudonyme 3dd979e1', query: 'milk', status: 'sent', reason: null }],
          },
          preferences: { diets: ['vegetarian'], allergens: [], favoriteCategories: [], pendingForService: false },
          consents: { personalization: true, analytics: false, updatedAt: '2026-12-02T10:00:00Z' },
        });
      }
      if (url.startsWith('/api/admin/flow')) {
        return json({
          totals: { received: 46, sent: 45, pending: 1, rejectedByService: 0, rejectedBySite: 1 },
          byType: [{ type: 'cart_item_added', received: 21, sent: 21, pending: 0, rejectedByService: 0 }],
          hourly: Array.from({ length: 24 }, (_, i) => ({ hour: new Date(Date.UTC(2026, 11, 2, i)).toISOString(), received: i === 23 ? 46 : 0, sent: i === 23 ? 45 : 0, rejectedByService: 0, rejectedBySite: 0 })),
          siteRejections: [{ at: '2026-12-02T10:00:00Z', type: 'cart_item_added', reason: 'quantity doit être un entier positif' }],
          serviceRejections: [],
          waiting: { preferences: 0, erasures: 0 },
        });
      }
      if (url.startsWith('/api/admin/recommendations')) {
        return json({
          features: [
            { feature: 'buy_again', blocks: 3, shown: 12, clicked: 3, dismissed: 3, clickRate: 25 },
            { feature: 'popular', blocks: 0, shown: 0, clicked: 0, dismissed: 0, clickRate: null },
          ],
          adds: [{ source: 'usual_basket', adds: 18, units: 18 }],
          usage: [
            { name: 'usual_basket_add_all', uses: 3, sessions: 3, villagers: 3, firstUse: '2026-12-02T10:00:00Z' },
            { name: 'replace_by', uses: 0, sessions: 0, villagers: 0, firstUse: null },
          ],
          sessions: 3,
          simulatedSessions: 1,
        });
      }
      if (url === '/api/admin/alerts') return json({ open: [], resolved: [], unread: 0 });
      if (url === '/api/cart') return json({ lines: [], itemCount: 0, totalBells: 0 });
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

describe('back-office', () => {
  it('ouvre « Ventes et stock » avec ses chiffres, un tableau pour chaque graphique, et change de période', async () => {
    const user = userEvent.setup();
    renderAt('/equipe');
    expect(await screen.findByRole('heading', { level: 1, name: 'Ventes et stock' })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('Ventes et stock · Back-office · Flowshopper'));
    expect(screen.getByRole('navigation', { name: 'Back-office' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ventes et stock' })).toHaveAttribute('aria-current', 'page');

    // Le titre s'affiche avant les données : on attend le tableau (plus lent sur une machine chargée).
    const best = await screen.findByRole('table', { name: 'Les 10 produits les plus vendus' }, { timeout: 3000 });
    expect(within(best).getAllByRole('row')[1]).toHaveTextContent('Romaine lettuce 1 piece570');
    expect(screen.getByText('1 sur 2 signalées au service de recommandation, qui ne les propose plus.')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Produits en rupture' })).getByText('Pas encore')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Période'), 'all');
    await waitFor(() => expect(requested).toContain('/api/admin/sales?period=all'));
  });

  it('montre les villageois sous pseudonyme, et ce que le service reçoit sur l’un d’eux', async () => {
    const user = userEvent.setup();
    renderAt('/equipe/villageois');
    await user.click(await screen.findByRole('link', { name: 'Villageois 3dd979e1' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Villageois 3dd979e1' })).toBeInTheDocument();
    expect(await screen.findByText('perso. oui, stats non', {}, { timeout: 3000 })).toBeInTheDocument();
    const latest = screen.getByRole('table', { name: /Les 20 derniers événements/ });
    expect(within(latest).getByText('{"query":"milk"}')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/V-\d{4}/);
  });

  it('affiche le flux et les refus avec leur raison, et peut inclure les sessions simulées', async () => {
    const user = userEvent.setup();
    renderAt('/equipe/flux');
    expect(await screen.findByText('quantity doit être un entier positif')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Événements par heure' })).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Exclure les sessions simulées' }));
    await waitFor(() => expect(requested).toContain('/api/admin/flow?simulated=include'));
  });

  it('donne le taux de clic par fonctionnalité et signale les fonctions jamais utilisées', async () => {
    renderAt('/equipe/recommandations');
    const table = await screen.findByRole('table', { name: 'Suggestions par fonctionnalité' });
    expect(within(table).getByRole('row', { name: /N’oubliez pas… 3 12 3 3 25 %/ })).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Utilisation de chaque fonctionnalité' })).getByText('Jamais utilisée')).toBeInTheDocument();
  });

  it('actualise la vue et l’annonce', async () => {
    const user = userEvent.setup();
    renderAt('/equipe/ventes');
    await screen.findByRole('table', { name: 'Les 10 produits les plus vendus' });
    const before = requested.filter((u) => u.startsWith('/api/admin/sales')).length;
    await user.click(screen.getByRole('button', { name: 'Actualiser' }));
    await waitFor(() => expect(requested.filter((u) => u.startsWith('/api/admin/sales')).length).toBe(before + 1));
    expect(await screen.findByText(/^Données à jour à/)).toBeInTheDocument();
  });

  it('limite l’employé à « Ventes et stock »', async () => {
    account = { id: 'S-0002', role: 'staff', staffRole: 'employee' };
    renderAt('/equipe/flux');
    expect(await screen.findByRole('heading', { level: 1, name: 'Accès réservé' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Back-office' });
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(['Ventes et stock']);
    expect(requested.some((u) => u.startsWith('/api/admin/flow'))).toBe(false);
  });

  it('est fermé aux villageois et aux visiteurs', async () => {
    account = { id: 'V-0042', role: 'villager' };
    const { unmount } = renderAt('/equipe');
    expect(await screen.findByText('Le back-office est réservé à l’équipe de Nook.')).toBeInTheDocument();
    unmount();
    account = null;
    renderAt('/equipe');
    expect(await screen.findByText('Connectez-vous avec un compte de l’équipe de Nook.')).toBeInTheDocument();
  });
});
