import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';

vi.mock('../src/lib/tracking', () => ({ track: vi.fn(), trackFeature: vi.fn(), setTrackingUser: vi.fn(), setTrackingConsent: vi.fn() }));
import { setTrackingConsent } from '../src/lib/tracking';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

let account: { id: string; role: string } | null;
let serverConsent: Record<string, unknown>;
let requested: string[];
let saved: unknown[];

beforeEach(() => {
  localStorage.clear(); // personne n'a encore choisi
  account = null;
  serverConsent = { decided: false, version: '2026-12-02' };
  requested = [];
  saved = [];
  vi.mocked(setTrackingConsent).mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      requested.push(url);
      if (url === '/api/auth/me') return account ? json({ account }) : json({}, 401);
      if (url === '/api/me/consents' && init?.method === 'PUT') {
        saved.push(JSON.parse(String(init.body)));
        serverConsent = { decided: true, ...JSON.parse(String(init.body)), version: '2026-12-02' };
        return json(serverConsent);
      }
      if (url === '/api/me/consents') return json(serverConsent);
      if (url === '/api/cart') return json({ lines: [], itemCount: 0, totalBells: 0 });
      if (url.startsWith('/api/recommendations/')) return json({ feature: 'popular', fallback: false, items: [] });
      if (url.startsWith('/api/categories')) return json([]);
      if (url.startsWith('/api/products?')) return json({ total: 0, items: [] });
      return json({}, 404);
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const renderAt = (path = '/') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

const stored = () => JSON.parse(localStorage.getItem('flowshopper.consent') ?? 'null');

describe('bandeau de première visite', () => {
  it('s’affiche en premier, n’envoie rien tant que rien n’est choisi, et « Tout refuser » est aussi simple qu’accepter', async () => {
    const user = userEvent.setup();
    renderAt();
    const banner = await screen.findByRole('region', { name: 'Vos données, votre choix' });
    expect(setTrackingConsent).toHaveBeenLastCalledWith(null);
    expect(within(banner).getByRole('button', { name: 'Tout accepter' })).toBeInTheDocument();

    await user.click(within(banner).getByRole('button', { name: 'Tout refuser' }));
    expect(screen.queryByRole('region', { name: 'Vos données, votre choix' })).not.toBeInTheDocument();
    expect(stored()).toMatchObject({ personalization: false, analytics: false, version: '2026-12-02' });
    expect(setTrackingConsent).toHaveBeenLastCalledWith({ personalization: false, analytics: false });
    expect(document.activeElement).toBe(document.getElementById('contenu'));
    await waitFor(() => expect(screen.getByText('Vos choix sont enregistrés.')).toBeInTheDocument());
  });

  it('« Choisir » propose deux cases séparées, décochées par défaut', async () => {
    const user = userEvent.setup();
    renderAt();
    await user.click(await screen.findByRole('button', { name: 'Choisir' }));
    const perso = screen.getByRole('checkbox', { name: 'Suggestions personnalisées' });
    const stats = screen.getByRole('checkbox', { name: 'Statistiques d’usage' });
    expect(perso).not.toBeChecked();
    expect(stats).not.toBeChecked();
    expect(perso).toHaveFocus();
    expect(perso).toHaveAccessibleDescription(/service de recommandation/);

    await user.click(perso);
    await user.click(screen.getByRole('button', { name: 'Enregistrer mes choix' }));
    expect(stored()).toMatchObject({ personalization: true, analytics: false });
  });

  it('ne s’affiche pas quand le choix est déjà fait', async () => {
    localStorage.setItem('flowshopper.consent', JSON.stringify({ personalization: false, analytics: true, version: '2026-12-02' }));
    renderAt();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('region', { name: 'Vos données, votre choix' })).not.toBeInTheDocument();
  });

  it('redemande le choix quand le texte a changé', async () => {
    localStorage.setItem('flowshopper.consent', JSON.stringify({ personalization: true, analytics: true, version: '2000-01-01' }));
    renderAt();
    expect(await screen.findByRole('region', { name: 'Vos données, votre choix' })).toBeInTheDocument();
  });
});

describe('villageois connecté', () => {
  it('reprend sur son compte le choix fait comme visiteur', async () => {
    localStorage.setItem('flowshopper.consent', JSON.stringify({ personalization: true, analytics: false, version: '2026-12-02' }));
    account = { id: 'V-0042', role: 'villager' };
    renderAt();
    await waitFor(() => expect(saved).toEqual([{ personalization: true, analytics: false }]));
  });

  it('applique le choix enregistré sur le serveur et, sans personnalisation, montre seulement « Populaire sur l’île »', async () => {
    account = { id: 'V-0042', role: 'villager' };
    serverConsent = { decided: true, personalization: false, analytics: true, version: '2026-12-02' };
    renderAt();
    await waitFor(() => expect(requested.some((u) => u.startsWith('/api/recommendations/popular'))).toBe(true));
    expect(requested.some((u) => u.startsWith('/api/recommendations/buy_again'))).toBe(false);
    expect(screen.queryByRole('region', { name: 'Vos données, votre choix' })).not.toBeInTheDocument();
    expect(stored()).toMatchObject({ personalization: false, analytics: true });
  });

  it('modifie ses choix depuis « Vos données et vos choix »', async () => {
    const user = userEvent.setup();
    account = { id: 'V-0042', role: 'villager' };
    serverConsent = { decided: true, personalization: true, analytics: true, version: '2026-12-02' };
    renderAt('/confidentialite');
    expect(await screen.findByText(/suggestions personnalisées acceptées, statistiques d’usage acceptées/)).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Suggestions personnalisées' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer mes choix' }));
    await waitFor(() => expect(saved).toEqual([{ personalization: false, analytics: true }]));
    expect(await screen.findByText(/suggestions personnalisées refusées/)).toBeInTheDocument();
    expect(document.title).toBe('Vos données et vos choix · Flowshopper');
  });
});
