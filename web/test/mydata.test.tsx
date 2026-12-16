import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';

vi.mock('../src/lib/tracking', () => ({ track: vi.fn(), trackFeature: vi.fn(), setTrackingUser: vi.fn(), setTrackingConsent: vi.fn() }));

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const DATA = {
  account: { id: 'V-0042', createdAt: '2026-11-25T10:00:00.000Z' },
  orders: 3,
  cartItems: 1,
  preferences: { diets: ['vegetarian'], allergens: ['nuts'], favoriteCategories: [] },
  consents: { personalization: true, analytics: false, updatedAt: '2026-12-02T08:00:00.000Z' },
  events: {
    total: 2,
    sentToService: 1,
    pending: 1,
    siteOnly: 0,
    limit: 50,
    latest: [
      { type: 'search_performed', occurredAt: '2026-12-02T09:10:00.000Z', productId: null, productName: null, detail: 'milk', sharing: 'pending' },
      { type: 'product_viewed', occurredAt: '2026-12-02T09:00:00.000Z', productId: 'FS-0001', productName: 'Coral Bay Gourmet Baguette 1 piece', detail: null, sharing: 'sent' },
    ],
  },
};

let account: { id: string; role: string } | null;
let erases: unknown[];

beforeEach(() => {
  account = { id: 'V-0042', role: 'villager' };
  erases = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/auth/me') return account ? json({ account }) : json({}, 401);
      if (url === '/api/me/data') return json(DATA);
      if (url === '/api/me' && init?.method === 'DELETE') {
        const body = JSON.parse(String(init.body));
        erases.push(body);
        if (body.confirm.toUpperCase() !== 'V-0042') {
          return json({ error: 'confirmation_required', message: 'Pour confirmer, tapez votre identifiant V-0042.' }, 400);
        }
        return json({ erased: true, ordersKept: 3, eventsDeleted: 2, serviceDone: true });
      }
      if (url === '/api/me/consents') return json({ decided: true, personalization: true, analytics: false, version: '2026-12-02' });
      if (url === '/api/cart') return json({ lines: [], itemCount: 0, totalBells: 0 });
      return json({}, 404);
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const renderAt = (path = '/mes-donnees') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

describe('« Mes données »', () => {
  it('montre le compte, les choix, les préférences et les actions enregistrées, avec ce qui est partagé', async () => {
    renderAt();
    expect(await screen.findByRole('heading', { level: 1, name: 'Mes données' })).toBeInTheDocument();
    expect(document.title).toBe('Mes données · Flowshopper');
    expect(await screen.findByText('V-0042', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '3 commandes' })).toHaveAttribute('href', '/mes-commandes');
    expect(screen.getByText(/Suggestions personnalisées acceptées, statistiques d’usage refusées/)).toBeInTheDocument();

    const table = screen.getByRole('table', { name: /Vos actions, la plus récente en premier/ });
    const rows = within(table).getAllByRole('row');
    expect(within(rows[1]).getAllByRole('cell').map((c) => c.textContent).slice(1)).toEqual(['Recherche', '« milk »', 'Pas encore']);
    expect(within(rows[2]).getAllByRole('cell').map((c) => c.textContent).slice(1)).toEqual([
      'Fiche produit vue',
      'Coral Bay Gourmet Baguette 1 piece',
      'Oui',
    ]);
  });

  it('demande de retaper l’identifiant, annonce l’erreur, et « Annuler » rend le focus au bouton', async () => {
    const user = userEvent.setup();
    renderAt();
    const open = await screen.findByRole('button', { name: 'Effacer mon compte…' });
    await user.click(open);
    const input = screen.getByLabelText('Pour confirmer, tapez votre identifiant (V-0042)');
    expect(input).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Effacer définitivement' })).toBeDisabled();

    await user.type(input, 'V-0043');
    await user.click(screen.getByRole('button', { name: 'Effacer définitivement' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Pour confirmer, tapez votre identifiant V-0042.');
    expect(input).toHaveAttribute('aria-invalid', 'true');

    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Effacer mon compte…' })).toHaveFocus());
  });

  it('efface le compte, déconnecte, et dit ce qui est gardé et si le service est prévenu', async () => {
    const user = userEvent.setup();
    renderAt();
    await user.click(await screen.findByRole('button', { name: 'Effacer mon compte…' }));
    await user.type(screen.getByLabelText(/Pour confirmer/), 'v-0042');
    await user.click(screen.getByRole('button', { name: 'Effacer définitivement' }));

    const title = await screen.findByRole('heading', { level: 1, name: 'Votre compte est effacé' });
    await waitFor(() => expect(title).toHaveFocus());
    expect(erases).toEqual([{ confirm: 'v-0042' }]);
    expect(screen.getByText(/3 commandes sont gardées pour la comptabilité, sans aucun lien avec vous/)).toBeInTheDocument();
    expect(screen.getByText(/Notre service de recommandation a aussi effacé vos données/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Se connecter' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Vos données, votre choix' })).not.toBeInTheDocument();
  });

  it('invite un visiteur à se connecter', async () => {
    account = null;
    renderAt();
    expect(await screen.findByText('Connectez-vous pour voir vos données.')).toBeInTheDocument();
  });
});
