import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import type { Alert } from '../src/backoffice/types';
import { FakeWebSocket } from './fake-websocket';

vi.mock('../src/lib/tracking', () => ({ track: vi.fn(), trackFeature: vi.fn(), setTrackingUser: vi.fn(), setTrackingConsent: vi.fn() }));

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const alert = (over: Partial<Alert>): Alert => ({
  id: 1,
  kind: 'stock_low',
  severity: 'warning',
  title: 'Stock bas : Ketchup 500 g',
  detail: 'Plus que 3 en stock (commande O-024836).',
  count: 1,
  createdAt: '2026-12-04T14:05:00Z',
  updatedAt: '2026-12-04T14:05:00Z',
  resolvedAt: null,
  acknowledgedAt: null,
  acknowledgedBy: null,
  ...over,
});

let open: Alert[];
let resolved: Alert[];
let requested: { url: string; method: string }[];

beforeEach(() => {
  open = [alert({})];
  resolved = [];
  requested = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      requested.push({ url, method });
      if (url === '/api/auth/me') return json({ account: { id: 'S-0002', role: 'staff', staffRole: 'employee' } });
      if (url === '/api/me/consents') return json({ decided: true, personalization: false, analytics: false, version: '2026-12-02' });
      if (url === '/api/admin/alerts') return json({ open, resolved, unread: open.filter((a) => !a.acknowledgedAt).length });
      const ack = url.match(/^\/api\/admin\/alerts\/(\d+)\/ack$/);
      if (ack && method === 'POST') {
        open = open.map((a) => (a.id === Number(ack[1]) ? { ...a, acknowledgedAt: '2026-12-04T14:10:00Z', acknowledgedBy: 'S-0002' } : a));
        return json(open.find((a) => a.id === Number(ack[1])));
      }
      if (url.startsWith('/api/admin/sales')) return json({ error: 'x', message: 'Chargement des ventes impossible.' }, 500);
      if (url === '/api/cart') return json({ lines: [], itemCount: 0, totalBells: 0 });
      return json({}, 404);
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const renderBackoffice = () =>
  render(
    <MemoryRouter initialEntries={['/equipe/ventes']}>
      <App />
    </MemoryRouter>,
  );

async function connected() {
  await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
  const ws = FakeWebSocket.last();
  act(() => ws.open());
  return ws;
}

describe('alertes du back-office', () => {
  it('affiche les alertes en cours avec leur gravité écrite, et « Vu » les marque comme lues', async () => {
    const user = userEvent.setup();
    renderBackoffice();
    const panel = await screen.findByRole('complementary', { name: /Alertes/ });
    expect(await within(panel).findByText('1 en cours, dont 1 nouvelle')).toBeInTheDocument();
    expect(within(panel).getByText('À surveiller')).toBeInTheDocument();
    expect(within(panel).getByText('Stock bas : Ketchup 500 g')).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: 'Vu : Stock bas : Ketchup 500 g' }));
    expect(await within(panel).findByText(/Vue par S-0002 à/)).toBeInTheDocument();
    expect(within(panel).getByText('1 en cours')).toBeInTheDocument();
    expect(screen.getByText('Alerte marquée comme vue : Stock bas : Ketchup 500 g.')).toBeInTheDocument();
    expect(requested).toContainEqual({ url: '/api/admin/alerts/1/ack', method: 'POST' });
  });

  it('une nouvelle alerte critique arrive en direct et est annoncée tout de suite', async () => {
    renderBackoffice();
    const panel = await screen.findByRole('complementary', { name: /Alertes/ });
    await within(panel).findByText('Stock bas : Ketchup 500 g');
    const ws = await connected();

    open = [alert({ id: 2, kind: 'stock_out', severity: 'critical', title: 'Rupture : Ketchup 500 g', detail: 'Le dernier exemplaire vient d’être vendu.' }), ...open];
    act(() => ws.receive('alert:changed', { id: 2, change: 'new', severity: 'critical', title: 'Rupture : Ketchup 500 g' }));

    expect(await within(panel).findByText('Rupture : Ketchup 500 g')).toBeInTheDocument();
    expect(within(panel).getByText('Critique')).toBeInTheDocument();
    expect(screen.getAllByRole('alert').some((el) => el.textContent === 'Nouvelle alerte critique : Rupture : Ketchup 500 g.')).toBe(true);
    expect(within(panel).getByText('2 en cours, dont 2 nouvelles')).toBeInTheDocument();
  });

  it('une alerte réglée quitte la liste, est annoncée poliment et reste visible 24 h', async () => {
    renderBackoffice();
    const panel = await screen.findByRole('complementary', { name: /Alertes/ });
    await within(panel).findByText('Stock bas : Ketchup 500 g');
    const ws = await connected();

    resolved = [{ ...open[0], resolvedAt: '2026-12-04T14:30:00Z', detail: 'De nouveau 20 en stock.' }];
    open = [];
    act(() => ws.receive('alert:changed', { id: 1, change: 'resolved', severity: 'warning', title: 'Stock bas : Ketchup 500 g' }));

    expect(await within(panel).findByText('aucune en cours')).toBeInTheDocument();
    expect(screen.getByText('Alerte réglée : Stock bas : Ketchup 500 g.')).toBeInTheDocument();
    expect(within(panel).getByText('Réglées dans les dernières 24 h (1)')).toBeInTheDocument();
  });
});
