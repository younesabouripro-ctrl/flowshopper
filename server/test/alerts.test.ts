import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed } from '../src/db/seed.js';
import { createAlertService, LOW_STOCK } from '../src/services/alerts.js';
import { createAuthService } from '../src/services/auth.js';
import { createEventForwarder } from '../src/services/forwarder.js';
import { createLiveHub } from '../src/services/live.js';
import { createStripeProvider, type PaymentProvider } from '../src/services/stripe.js';

const SECRET = 'whsec_test_alertes';
const stripe = new Stripe('sk_test_alertes');

let db: DB;
let app: ReturnType<typeof buildApp>;
let clock = new Date('2026-12-04T15:00:00Z');
const live = createLiveHub({ backofficeDelayMs: 10 });
let alerts: ReturnType<typeof createAlertService>;
let manager = '';
let employee = '';
let villager = '';
let refundFails = false;

const verifier = createStripeProvider({ secretKey: 'sk_test_alertes', webhookSecret: SECRET });
let session = 0;
const provider: PaymentProvider = {
  async createCheckout() {
    session += 1;
    return { sessionId: `cs_alert_${session}`, url: `https://checkout.stripe.com/c/pay/cs_alert_${session}` };
  },
  async expireCheckout() {},
  async refund() {
    if (refundFails) throw new Error('Stripe indisponible');
  },
  verify: verifier.verify,
};

const req = (method: 'GET' | 'POST' | 'DELETE', url: string, cookie: string, payload?: object) =>
  app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });

async function signIn(id: string, pin: string) {
  await app.inject({ method: 'POST', url: '/api/auth/choose-pin', payload: { id, pin, pinConfirm: pin } });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { id, pin } });
  return `fs_session=${res.cookies.find((x) => x.name === 'fs_session')!.value}`;
}

let eventNumber = 0;
function webhook(type: string, object: Record<string, unknown>) {
  const payload = JSON.stringify({ id: `evt_alert_${++eventNumber}`, object: 'event', type, data: { object } });
  return app.inject({
    method: 'POST',
    url: '/api/webhooks/stripe',
    payload,
    headers: { 'content-type': 'application/json', 'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET }) },
  });
}

/** Passe à la caisse pour `quantity` × produit et rend ce qu'il faut pour simuler le webhook. */
async function pay(productId: string, quantity: number) {
  await req('DELETE', '/api/cart', villager);
  await req('POST', '/api/cart/items', villager, { productId, quantity });
  const { paymentId } = (await req('POST', '/api/checkout', villager, {})).json() as { paymentId: string };
  const row = db.prepare('SELECT stripe_session_id, total_bells FROM payments WHERE id = ?').get(paymentId) as {
    stripe_session_id: string;
    total_bells: number;
  };
  const completed = () =>
    webhook('checkout.session.completed', {
      id: row.stripe_session_id,
      client_reference_id: paymentId,
      payment_status: 'paid',
      amount_total: row.total_bells,
      currency: 'eur',
      payment_intent: `pi_${paymentId}`,
    });
  return { paymentId, completed };
}

const open = (cookie: string) => req('GET', '/api/admin/alerts', cookie).then((r) => r.json());
const setStock = (id: string, stock: number) => db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(stock, id);

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  const auth = createAuthService(db);
  auth.ensureStaffAccounts([
    { id: 'S-0001', pin: '4826' },
    { id: 'S-0002', pin: '1357', staffRole: 'employee' },
  ]);
  alerts = createAlertService(db, { live, now: () => clock });
  app = buildApp(db, { auth, live, alerts, payment: { provider } });
  await app.ready();
  manager = await signIn('S-0001', '4826');
  employee = await signIn('S-0002', '1357');
  villager = await signIn('V-0042', '2580');
});

afterAll(async () => {
  await app.close();
  db.close();
});

describe('alertes : règles', () => {
  it('une seule alerte ouverte par clé ; une aggravation redevient nouvelle ; fermée quand le problème disparaît', () => {
    const sent = vi.spyOn(live, 'alert');
    const low = alerts.raise({ key: 't:1', kind: 'stock_low', severity: 'warning', audience: 'all', title: 'Stock bas', detail: 'Plus que 3' });
    alerts.acknowledge(low.id, 'S-0001', 'manager');
    const out = alerts.raise({ key: 't:1', kind: 'stock_out', severity: 'critical', audience: 'all', title: 'Rupture', detail: 'Plus rien' });
    expect(out.id).toBe(low.id);
    expect(out.acknowledged_at).toBeNull(); // aggravée : à revoir
    expect(sent).toHaveBeenLastCalledWith(expect.objectContaining({ change: 'new', severity: 'critical' }), 'all');
    alerts.resolve('t:1');
    expect(sent).toHaveBeenLastCalledWith(expect.objectContaining({ change: 'resolved' }), 'all');
    const again = alerts.raise({ key: 't:1', kind: 'stock_low', severity: 'warning', audience: 'all', title: 'Stock bas', detail: 'x' });
    expect(again.id).not.toBe(low.id); // un nouveau problème : une nouvelle alerte
    alerts.resolve('t:1');
    sent.mockRestore();
  });

  it('service injoignable : alerte au 2e échec d’affilée, au gérant seul ; fermée dès qu’il répond', () => {
    const sent = vi.spyOn(live, 'alert');
    alerts.recoHealth({ ok: false, reason: 'connexion impossible' });
    expect(sent).not.toHaveBeenCalled();
    alerts.recoHealth({ ok: false, reason: 'connexion impossible' });
    expect(sent).toHaveBeenCalledWith(expect.objectContaining({ title: 'Service de recommandation injoignable', severity: 'critical' }), 'manager');
    expect(alerts.list('employee').open.find((a) => a.kind === 'reco_down')).toBeUndefined();
    const down = alerts.list('manager').open.find((a) => a.kind === 'reco_down')!;
    expect(down.detail).toMatch(/^Raison : connexion impossible\. \d+ événements? en attente d'envoi, rien n'est perdu/);
    alerts.recoHealth({ ok: true });
    expect(alerts.list('manager').open.find((a) => a.kind === 'reco_down')).toBeUndefined();
    expect(alerts.list('manager').resolved[0]).toMatchObject({ kind: 'reco_down', detail: expect.stringContaining('répond de nouveau') });
    sent.mockRestore();
  });

  it('événements refusés : une alerte par heure, avec le total', () => {
    alerts.eventsRejected(3, 'unknown_product');
    alerts.eventsRejected(2, 'invalid_field');
    const a = alerts.list('manager').open.find((x) => x.kind === 'events_rejected')!;
    expect(a.title).toBe('5 événements refusés par le service');
    expect(a.detail).toContain('Dernière raison : invalid_field');
    clock = new Date('2026-12-04T16:05:00Z');
    alerts.eventsRejected(1, 'x');
    expect(alerts.list('manager').open.filter((x) => x.kind === 'events_rejected')).toHaveLength(2);
    clock = new Date('2026-12-04T15:00:00Z');
  });
});

describe('alertes : détecteurs branchés', () => {
  it('une vente qui fait passer le stock bas puis à 0 lève l’alerte, aggravée en rupture', async () => {
    setStock('FS-0001', LOW_STOCK + 2);
    const first = await pay('FS-0001', 3);
    await first.completed();
    let a = (await open(employee)).open.find((x: { title: string }) => x.title.startsWith('Stock bas'));
    expect(a).toMatchObject({ severity: 'warning', detail: expect.stringMatching(/^Plus que 4 en stock \(commande O-\d{6}\)\.$/) });

    const second = await pay('FS-0001', 4);
    await second.completed();
    a = (await open(employee)).open.find((x: { kind: string }) => x.kind === 'stock_out');
    expect(a).toMatchObject({ severity: 'critical', title: expect.stringMatching(/^Rupture : /) });
    expect((await open(employee)).open.filter((x: { title: string }) => x.title.includes('Stock bas'))).toHaveLength(0);

    setStock('FS-0001', 20);
    alerts.checkStock(['FS-0001']);
    expect((await open(employee)).open.find((x: { kind: string }) => x.kind === 'stock_out')).toBeUndefined();
  });

  it('paiement revenu de Stripe sans webhook depuis 2 min : alerte, fermée à l’arrivée du webhook', async () => {
    setStock('FS-0002', 50);
    const p = await pay('FS-0002', 1);
    await req('GET', `/api/checkout/${p.paymentId}`, villager); // le villageois revient de Stripe
    const { returned_at } = db.prepare('SELECT returned_at FROM payments WHERE id = ?').get(p.paymentId) as { returned_at: string };
    expect(returned_at).not.toBeNull();
    clock = new Date(Date.parse(returned_at) + 60_000);
    alerts.checkPayments();
    expect((await open(manager)).open.find((x: { kind: string }) => x.kind === 'payment_no_webhook')).toBeUndefined();
    clock = new Date(Date.parse(returned_at) + 3 * 60_000);
    alerts.checkPayments();
    const a = (await open(employee)).open.find((x: { kind: string }) => x.kind === 'payment_no_webhook');
    expect(a.detail).toContain('stripe listen');
    expect(a.detail).toContain(p.paymentId);
    await p.completed();
    expect((await open(employee)).open.find((x: { kind: string }) => x.kind === 'payment_no_webhook')).toBeUndefined();
    clock = new Date('2026-12-04T15:00:00Z');
  });

  it('remboursement impossible : alerte critique pour tout le personnel', async () => {
    setStock('FS-0003', 50);
    const p = await pay('FS-0003', 1);
    setStock('FS-0003', 0);
    refundFails = true;
    await p.completed();
    refundFails = false;
    const a = (await open(employee)).open.find((x: { kind: string }) => x.kind === 'payment_refund');
    expect(a).toMatchObject({ severity: 'critical', detail: expect.stringContaining('tableau de bord Stripe') });
  });

  it('l’envoi au service signale ses pannes et les événements refusés', async () => {
    const onHealth = vi.fn();
    const onRejected = vi.fn();
    db.prepare(
      "INSERT INTO events (received_at, occurred_at, type, session_id, user_id, product_id, payload, simulated) VALUES (?, ?, 'product_viewed', 's', NULL, 'FS-0001', ?, 0)",
    ).run(clock.toISOString(), clock.toISOString(), JSON.stringify({ type: 'product_viewed', session_id: 's', occurred_at: clock.toISOString(), product_id: 'FS-0001' }));
    const rejecting = createEventForwarder(db, {
      baseUrl: 'http://reco.test',
      onRejected,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ accepted: 0, rejected: [{ index: 0, reason: 'unknown_product' }] }), { status: 202 })) as unknown as typeof fetch,
    });
    await rejecting.flushOnce();
    expect(onRejected).toHaveBeenCalledWith(1, 'unknown_product');

    const down = createEventForwarder(db, {
      baseUrl: 'http://reco.test',
      intervalMs: 5,
      onHealth,
      fetchImpl: (async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
    });
    db.prepare("UPDATE events SET forwarded_at = NULL WHERE type = 'product_viewed'").run();
    down.start();
    await vi.waitFor(() => expect(onHealth).toHaveBeenCalledWith({ ok: false, reason: 'connexion impossible' }));
    down.stop();
  });
});

describe('routes des alertes', () => {
  it('réservées à l’équipe ; l’employé ne voit pas les alertes du gérant ; « Vu » enregistre qui', async () => {
    expect((await req('GET', '/api/admin/alerts', villager)).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/alerts', '')).statusCode).toBe(401);
    alerts.raise({ key: 'r:1', kind: 'reco_down', severity: 'critical', audience: 'manager', title: 'Service', detail: 'd' });
    const mine = await open(manager);
    const theirs = await open(employee);
    const managerOnly = mine.open.find((a: { title: string }) => a.title === 'Service');
    expect(managerOnly).toBeDefined();
    expect(theirs.open.find((a: { title: string }) => a.title === 'Service')).toBeUndefined();
    expect((await req('POST', `/api/admin/alerts/${managerOnly.id}/ack`, employee)).statusCode).toBe(404);

    const before = mine.unread;
    const ack = await req('POST', `/api/admin/alerts/${managerOnly.id}/ack`, manager);
    expect(ack.json()).toMatchObject({ acknowledgedBy: 'S-0001', resolvedAt: null });
    expect((await open(manager)).unread).toBe(before - 1);
    expect(JSON.stringify(await open(manager))).not.toMatch(/V-\d{4}/);
  });
});
