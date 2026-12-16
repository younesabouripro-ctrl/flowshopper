import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { paymentTiming } from '../src/shop/PaymentPage';
import type { Payment } from '../src/lib/types';
import { FakeWebSocket } from './fake-websocket';

vi.mock('../src/lib/tracking', () => ({ track: vi.fn(), trackFeature: vi.fn(), setTrackingUser: vi.fn(), setTrackingConsent: vi.fn() }));

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const payment = (over: Partial<Payment> = {}): Payment => ({
  id: 'P-1',
  status: 'pending',
  orderId: null,
  totalBells: 570,
  itemCount: 3,
  failure: null,
  createdAt: '2026-12-04T15:00:00Z',
  updatedAt: '2026-12-04T15:00:00Z',
  ...over,
});

let account: { id: string; role: string } | null;
let current: Payment;
let requested: { url: string; method: string }[];
let orders: { id: string; number: number; date: string; lineCount: number; itemCount: number; totalBells: number }[];

beforeEach(() => {
  account = { id: 'V-0042', role: 'villager' };
  current = payment();
  requested = [];
  orders = [{ id: 'O-024835', number: 7, date: '2026-10-31', lineCount: 2, itemCount: 3, totalBells: 500 }];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      requested.push({ url, method: init?.method ?? 'GET' });
      if (url === '/api/auth/me') return account ? json({ account }) : json({}, 401);
      if (url === '/api/me/consents') return json({ decided: true, personalization: false, analytics: false, version: '2026-12-02' });
      if (url === '/api/cart') return json({ lines: [], itemCount: 0, totalBells: 0 });
      if (url === '/api/checkout/P-1') return json(current);
      if (url === '/api/checkout/P-1/cancel') {
        current = payment({ status: 'cancelled', failure: 'Paiement annulé avant d’être payé.' });
        return json(current);
      }
      if (url.startsWith('/api/checkout/')) return json({ error: 'payment_not_found', message: 'Paiement introuvable.' }, 404);
      if (url.startsWith('/api/me/orders')) return json({ total: orders.length, items: orders });
      if (url.startsWith('/api/categories')) return json([]);
      return json({}, 404);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

async function connected() {
  await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
  const ws = FakeWebSocket.last();
  act(() => ws.open());
  return ws;
}

describe('page de retour du paiement', () => {
  it('attend le webhook, puis affiche la commande confirmée en direct, sans recharger', async () => {
    renderAt('/paiement/P-1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Paiement en cours de vérification' })).toBeInTheDocument();
    expect(screen.getByText(/Votre commande sera confirmée dès que Stripe nous l’aura signalé/)).toBeInTheDocument();
    expect(screen.queryByText(/Commande confirmée/)).not.toBeInTheDocument();

    const ws = await connected();
    current = payment({ status: 'paid', orderId: 'O-024836' });
    act(() => ws.receive('payment:updated', { payment_id: 'P-1', status: 'paid', order_id: 'O-024836' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Commande confirmée' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voir ma commande' })).toHaveAttribute('href', '/mes-commandes/O-024836');
    // Annoncé aux lecteurs d'écran (zone role=status), sans déplacer le focus.
    expect(screen.getByText('Commande confirmée : O-024836.')).toBeInTheDocument();
    expect(document.title).toBe('Commande confirmée · Flowshopper');
  });

  it('ignore le message d’un autre paiement', async () => {
    renderAt('/paiement/P-1');
    await screen.findByRole('heading', { name: 'Paiement en cours de vérification' });
    const ws = await connected();
    const before = requested.filter((r) => r.url === '/api/checkout/P-1').length;
    act(() => ws.receive('payment:updated', { payment_id: 'P-autre', status: 'paid', order_id: 'O-1' }));
    expect(requested.filter((r) => r.url === '/api/checkout/P-1').length).toBe(before);
  });

  it('explique quoi faire si la confirmation tarde', async () => {
    // Vraie attente, raccourcie (30 s sur le site) : pas d'horloge simulée, qui dépend de la vitesse de la machine.
    paymentTiming.slowMs = 50;
    try {
      renderAt('/paiement/P-1');
      await screen.findByRole('heading', { name: 'Paiement en cours de vérification' });
      expect(screen.queryByText(/Vous ne serez pas débité deux fois/)).not.toBeInTheDocument();
      expect(await screen.findByText(/Vous ne serez pas débité deux fois/, {}, { timeout: 3000 })).toBeInTheDocument();
    } finally {
      paymentTiming.slowMs = 30_000;
    }
  });

  it('« Retour » depuis Stripe annule le paiement et rassure sur le panier', async () => {
    renderAt('/paiement/P-1?annule=1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Paiement annulé' })).toBeInTheDocument();
    expect(screen.getByText(/Aucun montant n’a été débité. Votre panier est intact./)).toBeInTheDocument();
    expect(requested).toContainEqual({ url: '/api/checkout/P-1/cancel', method: 'POST' });
  });

  it('remboursé (rupture au moment de confirmer) : explique pourquoi', async () => {
    current = payment({ status: 'refunded', failure: 'Plus assez de stock au moment de confirmer : Ketchup.' });
    renderAt('/paiement/P-1');
    expect(await screen.findByRole('heading', { name: 'Paiement remboursé' })).toBeInTheDocument();
    expect(screen.getByText(/Ketchup. Votre paiement a été remboursé/)).toBeInTheDocument();
  });

  it('paiement d’un autre villageois ou inconnu : message clair', async () => {
    renderAt('/paiement/P-inconnu');
    expect(await screen.findByRole('alert')).toHaveTextContent('Paiement introuvable.');
  });
});

describe('mes commandes en direct', () => {
  it('une commande confirmée dans un autre onglet apparaît sans recharger, et elle est annoncée', async () => {
    renderAt('/mes-commandes');
    expect(await screen.findByText('1 commande, page 1 sur 1')).toBeInTheDocument();
    const ws = await connected();
    orders = [{ id: 'O-024836', number: 8, date: '2026-12-04', lineCount: 2, itemCount: 3, totalBells: 570 }, ...orders];
    act(() => ws.receive('order:confirmed', { order_id: 'O-024836' }));
    expect(await screen.findByText('Nouvelle commande confirmée : O-024836.')).toBeInTheDocument();
    expect(await screen.findByText('2 commandes, page 1 sur 1')).toBeInTheDocument();
    expect(screen.getByText('Nouvelle')).toBeInTheDocument();
  });
});
