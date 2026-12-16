import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { formatDate, plural } from '../src/lib/format';

vi.mock('../src/lib/tracking', () => ({ track: vi.fn(), trackFeature: vi.fn(), setTrackingUser: vi.fn(), setTrackingConsent: vi.fn() }));

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const product = {
  id: 'FS-0001', name: 'Coral Bay Gourmet Baguette 1 piece', brand: 'Coral Bay Gourmet', category: 'Food', subcategory: 'Bakery',
  description: '', size: 1, unit: 'piece', priceBells: 173, unitPriceBells: 173, unitPriceBasis: 'per piece', labels: [],
  allergens: ['gluten'], stock: 10, nutriscore: 'C', imageUrl: null,
  nutrition: { energyKcal: null, fatG: null, saturatedFatG: null, sugarsG: null, saltG: null, proteinG: null, fiberG: null },
};

let signedIn: boolean;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  signedIn = true;
  fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/auth/me') return signedIn ? json({ account: { id: 'V-0003', role: 'villager' } }) : json({}, 401);
    if (url.startsWith('/api/me/orders?')) {
      const offset = Number(new URL(url, 'http://x').searchParams.get('offset'));
      const items = Array.from({ length: offset === 0 ? 20 : 3 }, (_, i) => ({
        id: `O-${String(offset + i + 1).padStart(6, '0')}`, number: 23 - offset - i, date: '2026-10-31', lineCount: 4, itemCount: 5, totalBells: 1234,
      }));
      return json({ total: 23, items });
    }
    if (url === '/api/me/orders/O-000001') {
      return json({ id: 'O-000001', number: 23, date: '2026-10-31', lineCount: 1, itemCount: 2, totalBells: 346, lines: [{ product, quantity: 2, lineTotalBells: 346 }] });
    }
    if (url.startsWith('/api/me/orders/')) return json({ error: 'order_not_found', message: 'Commande introuvable.' }, 404);
    return json({}, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

describe('format', () => {
  it('écrit les dates et les pluriels en français', () => {
    expect(formatDate('2025-11-01')).toBe('1 novembre 2025');
    expect(formatDate('pas une date')).toBe('pas une date');
    expect(plural(1, 'article', 'articles')).toBe('1 article');
    expect(plural(3, 'article', 'articles')).toBe('3 articles');
  });
});

describe('mes commandes', () => {
  it('liste les commandes et passe à la page suivante', async () => {
    const user = userEvent.setup();
    renderAt('/mes-commandes');
    expect(await screen.findByText('23 commandes, page 1 sur 2')).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(21); // en-tête + 20 commandes
    expect(screen.getAllByText('1 234 clochettes').length).toBe(20);
    await user.click(screen.getByRole('button', { name: 'Page suivante' }));
    expect(await screen.findByText('23 commandes, page 2 sur 2')).toBeInTheDocument();
  });

  it('montre le lien « Mes commandes » dans l’en-tête', async () => {
    renderAt('/');
    expect(await screen.findByRole('link', { name: 'Mes commandes' })).toHaveAttribute('href', '/mes-commandes');
  });

  it('invite à se connecter quand personne n’est connecté', async () => {
    signedIn = false;
    renderAt('/mes-commandes');
    expect(await screen.findByText('Connectez-vous pour retrouver vos commandes.')).toBeInTheDocument();
  });

  it('affiche le détail d’une commande', async () => {
    renderAt('/mes-commandes/O-000001');
    expect(await screen.findByRole('heading', { level: 1, name: 'Commande du 31 octobre 2026' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Baguette 1 piece' })).toHaveAttribute('href', '/produit/FS-0001');
    expect(screen.getByText('173 clochettes × 2')).toBeInTheDocument();
  });

  it('signale une commande introuvable', async () => {
    renderAt('/mes-commandes/O-999999');
    expect(await screen.findByRole('alert')).toHaveTextContent('Cette commande est introuvable.');
  });
});
