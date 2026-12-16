import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';

vi.mock('../src/lib/tracking', () => ({ track: vi.fn(), trackFeature: vi.fn(), setTrackingUser: vi.fn(), setTrackingConsent: vi.fn() }));
import { setTrackingUser } from '../src/lib/tracking';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

let signedIn: { id: string; role: string } | null;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  signedIn = null;
  fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url === '/api/auth/me') return signedIn ? json({ account: signedIn }) : json({ error: 'not_signed_in' }, 401);
    if (url === '/api/auth/login') {
      if (body.id === 'V-0042' && body.pin === '2580') return json({ account: (signedIn = { id: 'V-0042', role: 'villager' }) });
      if (/^v-?0*12$/i.test(body.id)) return json({ error: 'pin_not_set', message: 'Première connexion', id: 'V-0012' }, 409);
      return json({ error: 'invalid_pin', message: 'Code PIN incorrect. Il vous reste 4 essai(s).' }, 400);
    }
    if (url === '/api/auth/choose-pin') return json({ account: (signedIn = { id: body.id, role: 'villager' }) });
    if (url === '/api/auth/signup') {
      if (body.pin !== body.pinConfirm) return json({ error: 'pin_mismatch', message: 'Les deux codes ne sont pas identiques.' }, 400);
      return json({ account: (signedIn = { id: 'V-1001', role: 'villager' }), isNew: true }, 201);
    }
    if (url === '/api/auth/logout') {
      signedIn = null;
      return json({ signedOut: true });
    }
    if (url.startsWith('/api/categories')) return json([]);
    if (url.startsWith('/api/products')) return json({ total: 0, items: [] });
    return json({}, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(setTrackingUser).mockClear();
});

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

describe('connexion', () => {
  it('propose « Se connecter » quand personne n’est connecté', async () => {
    renderAt('/');
    expect(await screen.findByRole('link', { name: 'Se connecter' })).toHaveAttribute('href', '/connexion');
  });

  it('connecte avec identifiant + PIN, puis affiche le compte et permet de se déconnecter', async () => {
    const user = userEvent.setup();
    renderAt('/connexion');
    await user.type(screen.getByLabelText('Identifiant'), 'V-0042');
    await user.type(screen.getByLabelText('Code PIN (4 chiffres)'), '2580');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByText('V-0042')).toBeInTheDocument();
    expect(setTrackingUser).toHaveBeenLastCalledWith('V-0042');

    await user.click(screen.getByRole('button', { name: 'Se déconnecter' }));
    expect(await screen.findByRole('link', { name: 'Se connecter' })).toBeInTheDocument();
    expect(setTrackingUser).toHaveBeenLastCalledWith(null);
  });

  it('n’accepte que des chiffres dans le PIN, 4 au plus', async () => {
    const user = userEvent.setup();
    renderAt('/connexion');
    const field = screen.getByLabelText('Code PIN (4 chiffres)');
    await user.type(field, '12ab345');
    expect(field).toHaveValue('1234');
  });

  it('affiche l’erreur du serveur', async () => {
    const user = userEvent.setup();
    renderAt('/connexion');
    await user.type(screen.getByLabelText('Identifiant'), 'V-0042');
    await user.type(screen.getByLabelText('Code PIN (4 chiffres)'), '9999');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Il vous reste 4 essai(s)');
  });

  it('fait choisir un PIN à la première connexion', async () => {
    const user = userEvent.setup();
    renderAt('/connexion');
    await user.type(screen.getByLabelText('Identifiant'), 'v12');
    await user.type(screen.getByLabelText('Code PIN (4 chiffres)'), '2580');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByRole('heading', { name: 'Choisissez votre code PIN' })).toHaveFocus();
    await user.type(screen.getByLabelText('Nouveau code PIN'), '2580');
    await user.type(screen.getByLabelText('Retapez le code PIN'), '2580');
    await user.click(screen.getByRole('button', { name: 'Enregistrer et me connecter' }));
    expect(await screen.findByText('V-0012')).toBeInTheDocument();
  });

  it('permet de revenir en arrière si ce n’est pas son identifiant', async () => {
    const user = userEvent.setup();
    renderAt('/connexion');
    await user.type(screen.getByLabelText('Identifiant'), 'V-0012');
    await user.type(screen.getByLabelText('Code PIN (4 chiffres)'), '2580');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    await user.click(await screen.findByRole('button', { name: 'Ce n’est pas mon identifiant' }));
    expect(screen.getByRole('heading', { name: 'Se connecter' })).toBeInTheDocument();
  });
});

describe('inscription', () => {
  it('crée un compte et affiche l’identifiant à noter', async () => {
    const user = userEvent.setup();
    renderAt('/inscription');
    await user.type(screen.getByLabelText('Code PIN'), '2580');
    await user.type(screen.getByLabelText('Retapez le code PIN'), '2580');
    await user.click(screen.getByRole('button', { name: 'Créer mon compte' }));
    expect(await screen.findByLabelText('Votre identifiant : V-1001')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Votre compte est créé' })).toHaveFocus());
  });

  it('signale deux PIN différents', async () => {
    const user = userEvent.setup();
    renderAt('/inscription');
    await user.type(screen.getByLabelText('Code PIN'), '2580');
    await user.type(screen.getByLabelText('Retapez le code PIN'), '2581');
    await user.click(screen.getByRole('button', { name: 'Créer mon compte' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('pas identiques');
  });
});
