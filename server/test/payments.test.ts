import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed } from '../src/db/seed.js';
import { createAuthService } from '../src/services/auth.js';
import { createConsentService } from '../src/services/consents.js';
import { createEventForwarder } from '../src/services/forwarder.js';
import { createLiveHub } from '../src/services/live.js';
import { createStripeProvider, isLiveKey, type PaymentProvider } from '../src/services/stripe.js';

const SECRET = 'whsec_test_unitaires';
const stripe = new Stripe('sk_test_unitaires');

let db: DB;
let app: ReturnType<typeof buildApp>;
let villager = '';
let staff = '';
const live = createLiveHub({ backofficeDelayMs: 10 });

/** Faux Stripe : garde les appels ; la vérification de signature est la vraie (SDK Stripe). */
const verifier = createStripeProvider({ secretKey: 'sk_test_unitaires', webhookSecret: SECRET });
const calls = { created: [] as Parameters<PaymentProvider['createCheckout']>[0][], expired: [] as string[], refunds: [] as string[][] };
let stripeDown = false;
let session = 0;
const provider: PaymentProvider = {
  async createCheckout(input) {
    if (stripeDown) throw new Error('connexion impossible');
    calls.created.push(input);
    session += 1;
    return { sessionId: `cs_test_${session}`, url: `https://checkout.stripe.com/c/pay/cs_test_${session}` };
  },
  async expireCheckout(id) {
    calls.expired.push(id);
  },
  async refund(intent, key) {
    calls.refunds.push([intent, key]);
  },
  verify: verifier.verify,
};

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, cookie = villager) =>
  app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });

async function signIn(id: string, pin: string) {
  await app.inject({ method: 'POST', url: '/api/auth/choose-pin', payload: { id, pin, pinConfirm: pin } });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { id, pin } });
  return `fs_session=${res.cookies.find((x) => x.name === 'fs_session')!.value}`;
}

let eventNumber = 0;
const stripeEvent = (type: string, object: Record<string, unknown>, id = `evt_test_${++eventNumber}`) => ({
  id,
  object: 'event',
  type,
  data: { object },
});

/** Envoie un webhook comme Stripe : corps JSON brut et en-tête Stripe-Signature (signé avec `secret`). */
function webhook(event: object, secret = SECRET, signature?: string) {
  const payload = JSON.stringify(event);
  const header = signature ?? stripe.webhooks.generateTestHeaderString({ payload, secret });
  return app.inject({
    method: 'POST',
    url: '/api/webhooks/stripe',
    payload,
    headers: { 'content-type': 'application/json', ...(header ? { 'stripe-signature': header } : {}) },
  });
}

const stockOf = (id: string) => (db.prepare('SELECT stock FROM products WHERE id = ?').get(id) as { stock: number }).stock;
const setStock = (id: string, stock: number) => db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(stock, id);
const paymentRow = (id: string) => db.prepare('SELECT * FROM payments WHERE id = ?').get(id) as Record<string, unknown>;

/** Panier de 2 × FS-0001 + 1 × FS-0002, puis passage à la caisse. */
async function checkout() {
  await req('DELETE', '/api/cart');
  setStock('FS-0001', 10);
  setStock('FS-0002', 10);
  await req('POST', '/api/cart/items', { productId: 'FS-0001', quantity: 2 });
  await req('POST', '/api/cart/items', { productId: 'FS-0002', quantity: 1 });
  const res = await req('POST', '/api/checkout', { session_id: 'onglet-1' });
  expect(res.statusCode).toBe(201);
  const { paymentId } = res.json() as { paymentId: string };
  const row = paymentRow(paymentId);
  return { paymentId, sessionId: row.stripe_session_id as string, total: row.total_bells as number };
}

/** L'objet checkout.session que Stripe envoie quand la carte est acceptée. */
const paidSession = (p: { paymentId: string; sessionId: string; total: number }, extra: Record<string, unknown> = {}) => ({
  id: p.sessionId,
  object: 'checkout.session',
  client_reference_id: p.paymentId,
  metadata: { payment_id: p.paymentId },
  payment_status: 'paid',
  status: 'complete',
  amount_total: p.total,
  currency: 'eur',
  payment_intent: `pi_${p.paymentId}`,
  ...extra,
});

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  const auth = createAuthService(db);
  auth.ensureStaffAccounts([{ id: 'S-0001', pin: '4826' }]);
  app = buildApp(db, { auth, live, payment: { provider, siteUrl: 'http://localhost:5173/' } });
  await app.ready();
  villager = await signIn('V-0042', '2580');
  staff = await signIn('S-0001', '4826');
  createConsentService(db).set('V-0042', { personalization: true, analytics: true });
});

afterAll(async () => {
  await app.close();
  db.close();
});

beforeEach(() => {
  stripeDown = false;
  calls.created.length = 0;
  calls.expired.length = 0;
  calls.refunds.length = 0;
  vi.restoreAllMocks();
});

describe('passage à la caisse', () => {
  it('est réservé à un villageois connecté, avec un panier non vide', async () => {
    expect((await req('POST', '/api/checkout', {}, '')).statusCode).toBe(401);
    expect((await req('POST', '/api/checkout', {}, staff)).statusCode).toBe(403);
    await req('DELETE', '/api/cart');
    const empty = await req('POST', '/api/checkout', {});
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error).toBe('empty_cart');
  });

  it('crée la page Stripe avec les lignes et le total du panier, sans toucher au stock ni au panier', async () => {
    const p = await checkout();
    const sent = calls.created[0];
    expect(sent.paymentId).toBe(p.paymentId);
    expect(sent.lines.map((l) => l.quantity)).toEqual([2, 1]);
    expect(sent.lines.reduce((n, l) => n + l.unitBells * l.quantity, 0)).toBe(p.total);
    expect(sent.successUrl).toBe(`http://localhost:5173/paiement/${p.paymentId}`);
    expect(sent.cancelUrl).toBe(`http://localhost:5173/paiement/${p.paymentId}?annule=1`);
    expect(sent.expiresAt - Date.now() / 1000).toBeGreaterThan(29 * 60);
    expect(stockOf('FS-0001')).toBe(10);
    expect((await req('GET', '/api/cart')).json().itemCount).toBe(3);
    expect((await req('GET', `/api/checkout/${p.paymentId}`)).json()).toMatchObject({ status: 'pending', orderId: null, itemCount: 3 });
  });

  it('refuse si le stock ne suffit plus, en nommant le produit', async () => {
    await req('DELETE', '/api/cart');
    setStock('FS-0003', 5);
    await req('POST', '/api/cart/items', { productId: 'FS-0003', quantity: 4 });
    setStock('FS-0003', 2);
    const res = await req('POST', '/api/checkout', {});
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'not_enough_stock', products: [{ productId: 'FS-0003', available: 2 }] });
    expect(calls.created).toHaveLength(0);
  });

  it('refuse un total sous le minimum de Stripe (50 clochettes)', async () => {
    const cheap = db.prepare('SELECT id FROM products WHERE price_bells < 50 AND stock > 0 LIMIT 1').get() as { id: string };
    await req('DELETE', '/api/cart');
    await req('POST', '/api/cart/items', { productId: cheap.id });
    const res = await req('POST', '/api/checkout', {});
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('amount_too_small');
  });

  it('Stripe injoignable : 503 avec un message clair, panier gardé', async () => {
    await req('DELETE', '/api/cart');
    await req('POST', '/api/cart/items', { productId: 'FS-0001', quantity: 2 });
    stripeDown = true;
    const res = await req('POST', '/api/checkout', {});
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: 'payment_unavailable' });
    expect(res.json().message).toContain('panier est gardé');
    expect((await req('GET', '/api/cart')).json().itemCount).toBe(2);
  });

  it('sans clés Stripe, le paiement est désactivé avec une explication', async () => {
    const other = openDb(':memory:');
    seed(other, { withOrders: false });
    const bare = buildApp(other, {});
    await bare.inject({ method: 'POST', url: '/api/auth/choose-pin', payload: { id: 'V-0042', pin: '2580', pinConfirm: '2580' } });
    const login = await bare.inject({ method: 'POST', url: '/api/auth/login', payload: { id: 'V-0042', pin: '2580' } });
    const cookie = `fs_session=${login.cookies.find((x) => x.name === 'fs_session')!.value}`;
    await bare.inject({ method: 'POST', url: '/api/cart/items', payload: { productId: 'FS-0001' }, headers: { cookie } });
    const res = await bare.inject({ method: 'POST', url: '/api/checkout', payload: {}, headers: { cookie } });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toBe('payment_not_configured');
    expect((await bare.inject({ method: 'POST', url: '/api/webhooks/stripe', payload: {} })).statusCode).toBe(503);
    await bare.close();
    other.close();
  });

  it('refuse une clé de production', () => {
    expect(isLiveKey('sk_live_abc')).toBe(true);
    expect(isLiveKey('rk_live_abc')).toBe(true);
    expect(isLiveKey('sk_test_abc')).toBe(false);
  });
});

describe('webhook Stripe : signature', () => {
  it('refuse un webhook sans signature, ou signé avec une autre clé, sans rien traiter', async () => {
    const p = await checkout();
    const event = stripeEvent('checkout.session.completed', paidSession(p));
    const missing = await webhook(event, SECRET, '');
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error).toBe('invalid_signature');
    expect((await webhook(event, 'whsec_une_autre_cle')).statusCode).toBe(400);
    expect((await webhook(event, SECRET, 't=1,v1=00ff')).statusCode).toBe(400);
    expect(db.prepare('SELECT COUNT(*) AS n FROM stripe_events WHERE id = ?').get(event.id)).toEqual({ n: 0 });
    expect(paymentRow(p.paymentId).status).toBe('pending');
    expect(stockOf('FS-0001')).toBe(10);
  });

  it('refuse un corps modifié après la signature', async () => {
    const p = await checkout();
    const event = stripeEvent('checkout.session.completed', paidSession(p));
    const header = stripe.webhooks.generateTestHeaderString({ payload: JSON.stringify(event), secret: SECRET });
    const tampered = { ...event, data: { object: { ...paidSession(p), amount_total: 1 } } };
    expect((await webhook(tampered, SECRET, header)).statusCode).toBe(400);
  });
});

describe('webhook Stripe : commande confirmée', () => {
  it('confirme la commande, baisse le stock, vide le panier, prépare order_placed et prévient en direct', async () => {
    const p = await checkout();
    const stock = vi.spyOn(live, 'stock');
    const confirmed = vi.spyOn(live, 'orderConfirmed');
    const payment = vi.spyOn(live, 'payment');
    const stale = vi.spyOn(live, 'stale');
    const backoffice = vi.spyOn(live, 'backoffice');
    const ordersBefore = (db.prepare('SELECT COUNT(*) AS n FROM orders').get() as { n: number }).n;

    // Avant le webhook, la page de retour ne confirme rien.
    expect((await req('GET', `/api/checkout/${p.paymentId}`)).json().status).toBe('pending');

    const res = await webhook(stripeEvent('checkout.session.completed', paidSession(p)));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ received: true, duplicate: false, result: 'confirmed' });

    const status = (await req('GET', `/api/checkout/${p.paymentId}`)).json();
    expect(status.status).toBe('paid');
    expect(status.orderId).toMatch(/^O-\d{6}$/);
    expect((db.prepare('SELECT COUNT(*) AS n FROM orders').get() as { n: number }).n).toBe(ordersBefore + 1);
    const order = (await req('GET', `/api/me/orders/${status.orderId}`)).json();
    expect(order.lines.map((l: { quantity: number }) => l.quantity).sort()).toEqual([1, 2]);
    expect(stockOf('FS-0001')).toBe(8);
    expect(stockOf('FS-0002')).toBe(9);
    expect((await req('GET', '/api/cart')).json().itemCount).toBe(0);

    const placed = db.prepare("SELECT session_id, user_id, payload FROM events WHERE type = 'order_placed' ORDER BY id DESC").get() as {
      session_id: string;
      user_id: string;
      payload: string;
    };
    expect(placed.session_id).toBe('onglet-1');
    expect(placed.user_id).toBe('V-0042');
    expect(JSON.parse(placed.payload)).toMatchObject({
      order_id: status.orderId,
      lines: [
        { product_id: 'FS-0001', quantity: 2 },
        { product_id: 'FS-0002', quantity: 1 },
      ],
    });

    expect(stock).toHaveBeenCalledWith('FS-0001', 8);
    expect(confirmed).toHaveBeenCalledWith('V-0042', status.orderId);
    expect(payment).toHaveBeenCalledWith('V-0042', { payment_id: p.paymentId, status: 'paid', order_id: status.orderId });
    expect(stale).toHaveBeenCalledWith('V-0042', expect.arrayContaining(['buy_again', 'usual']));
    expect(backoffice).toHaveBeenCalledWith('sales', 'flow', 'villagers');
  });

  it('garde dans le panier ce qui a été ajouté pendant le paiement', async () => {
    const p = await checkout();
    await req('POST', '/api/cart/items', { productId: 'FS-0001', quantity: 1 }); // 3 × FS-0001 désormais
    await webhook(stripeEvent('checkout.session.completed', paidSession(p)));
    const cart = (await req('GET', '/api/cart')).json();
    expect(cart.lines.map((l: { product: { id: string }; quantity: number }) => [l.product.id, l.quantity])).toEqual([['FS-0001', 1]]);
  });

  it('un même événement reçu deux fois n’est traité qu’une fois', async () => {
    const p = await checkout();
    const event = stripeEvent('checkout.session.completed', paidSession(p));
    const orders = () => (db.prepare('SELECT COUNT(*) AS n FROM orders').get() as { n: number }).n;
    const before = orders();

    const first = await webhook(event);
    const second = await webhook(event);
    expect(first.json()).toMatchObject({ duplicate: false, result: 'confirmed' });
    expect(second.statusCode).toBe(200); // 200 : Stripe arrête de le renvoyer
    expect(second.json()).toMatchObject({ duplicate: true });
    expect(orders()).toBe(before + 1);
    expect(stockOf('FS-0001')).toBe(8); // décrémenté une seule fois
    expect(db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'order_placed' AND payload LIKE ?").get(`%${paymentRow(p.paymentId).order_id}%`)).toEqual({ n: 1 });
  });

  it('un autre événement pour le même paiement ne crée pas une deuxième commande', async () => {
    const p = await checkout();
    await webhook(stripeEvent('checkout.session.completed', paidSession(p)));
    const again = await webhook(stripeEvent('checkout.session.async_payment_succeeded', paidSession(p)));
    expect(again.json().result).toBe('ignored');
    expect(stockOf('FS-0001')).toBe(8);
  });

  it('attend l’argent : une session terminée mais pas encore payée ne confirme rien', async () => {
    const p = await checkout();
    const res = await webhook(stripeEvent('checkout.session.completed', paidSession(p, { payment_status: 'unpaid' })));
    expect(res.json().result).toBe('ignored');
    expect(paymentRow(p.paymentId).status).toBe('pending');
  });
});

describe('webhook Stripe : cas d’échec', () => {
  it('produit épuisé entre-temps : pas de commande, stock intact, paiement remboursé', async () => {
    const p = await checkout();
    setStock('FS-0002', 0);
    const payment = vi.spyOn(live, 'payment');
    const res = await webhook(stripeEvent('checkout.session.completed', paidSession(p)));
    expect(res.json().result).toBe('refund');
    expect(calls.refunds).toEqual([[`pi_${p.paymentId}`, `refund-${p.paymentId}`]]);
    const row = paymentRow(p.paymentId);
    expect(row.status).toBe('refunded');
    expect(row.order_id).toBeNull();
    expect(row.failure).toContain('Plus assez de stock');
    expect(stockOf('FS-0001')).toBe(10);
    expect((await req('GET', '/api/cart')).json().itemCount).toBe(3);
    expect(payment).toHaveBeenLastCalledWith('V-0042', { payment_id: p.paymentId, status: 'refunded', order_id: null });
  });

  it('montant payé différent du panier : remboursé, pas de commande', async () => {
    const p = await checkout();
    await webhook(stripeEvent('checkout.session.completed', paidSession(p, { amount_total: p.total - 1 })));
    expect(paymentRow(p.paymentId)).toMatchObject({ status: 'refunded', order_id: null });
  });

  it('remboursement impossible : le paiement reste visible comme à rembourser', async () => {
    const p = await checkout();
    setStock('FS-0002', 0);
    const refund = vi.spyOn(provider, 'refund').mockRejectedValueOnce(new Error('Stripe indisponible'));
    await webhook(stripeEvent('checkout.session.completed', paidSession(p)));
    expect(refund).toHaveBeenCalled();
    expect(paymentRow(p.paymentId).status).toBe('refund_failed');
  });

  it('carte refusée : la raison est gardée, le paiement reste ouvert pour réessayer', async () => {
    const p = await checkout();
    await webhook(
      stripeEvent('payment_intent.payment_failed', {
        id: 'pi_x',
        object: 'payment_intent',
        metadata: { payment_id: p.paymentId },
        last_payment_error: { message: 'Votre carte a été refusée.' },
      }),
    );
    expect(paymentRow(p.paymentId)).toMatchObject({ status: 'pending', failure: 'Carte refusée : Votre carte a été refusée.' });
    expect(stockOf('FS-0001')).toBe(10);
  });

  it('page abandonnée : l’expiration annule le paiement sans toucher au stock', async () => {
    const p = await checkout();
    await webhook(stripeEvent('checkout.session.expired', { id: p.sessionId, client_reference_id: p.paymentId, status: 'expired' }));
    expect((await req('GET', `/api/checkout/${p.paymentId}`)).json().status).toBe('cancelled');
    expect(stockOf('FS-0001')).toBe(10);
    expect((await req('GET', '/api/cart')).json().itemCount).toBe(3);
  });

  it('« Retour » depuis Stripe : la page Stripe est fermée et le paiement annulé', async () => {
    const p = await checkout();
    const res = await req('POST', `/api/checkout/${p.paymentId}/cancel`);
    expect(res.json().status).toBe('cancelled');
    expect(calls.expired).toContain(p.sessionId);
    // Payé malgré tout (Stripe en retard) : remboursé, pas de commande.
    await webhook(stripeEvent('checkout.session.completed', paidSession(p)));
    expect(paymentRow(p.paymentId).status).toBe('refunded');
  });

  it('un nouveau passage à la caisse ferme la page Stripe précédente', async () => {
    const first = await checkout();
    const second = await checkout();
    await vi.waitFor(() => expect(calls.expired).toContain(first.sessionId));
    expect(paymentRow(first.paymentId).status).toBe('cancelled');
    expect(paymentRow(second.paymentId).status).toBe('pending');
  });

  it('un villageois ne voit pas le paiement d’un autre', async () => {
    const p = await checkout();
    const other = await signIn('V-0043', '2580');
    expect((await req('GET', `/api/checkout/${p.paymentId}`, undefined, other)).statusCode).toBe(404);
    expect((await req('POST', `/api/checkout/${p.paymentId}/cancel`, undefined, other)).statusCode).toBe(404);
  });

  it('un événement inconnu ou pour un paiement inconnu est accepté (200) et ignoré', async () => {
    expect((await webhook(stripeEvent('customer.created', { id: 'cus_1' }))).json().result).toBe('ignored');
    const res = await webhook(stripeEvent('checkout.session.completed', { id: 'cs_x', client_reference_id: 'P-inconnu', payment_status: 'paid' }));
    expect(res.json().result).toBe('ignored');
  });
});

describe('order_placed vers le service de recommandation', () => {
  it('part sans consentement, mais sans user_id si la personnalisation est refusée', async () => {
    db.prepare('UPDATE events SET forwarded_at = ?').run('2026-12-04T00:00:00Z');
    createConsentService(db).set('V-0042', { personalization: false, analytics: false });
    const p = await checkout();
    await webhook(stripeEvent('checkout.session.completed', paidSession(p)));
    const sent: { events: Record<string, unknown>[] }[] = [];
    const forwarder = createEventForwarder(db, {
      baseUrl: 'http://reco.test',
      fetchImpl: (async (_url: string, init: RequestInit) => {
        sent.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ accepted: 1, rejected: [] }), { status: 202 });
      }) as typeof fetch,
    });
    expect((await forwarder.flushOnce()).status).toBe('sent');
    const placed = sent[0].events.find((e) => e.type === 'order_placed')!;
    expect(placed).toMatchObject({ order_id: paymentRow(p.paymentId).order_id, user_id: null });
    createConsentService(db).set('V-0042', { personalization: true, analytics: true });
  });
});

describe('back-office et effacement', () => {
  it('la vue Ventes montre les paiements avec un pseudonyme, jamais l’identifiant', async () => {
    const res = await req('GET', '/api/admin/sales?period=30', undefined, staff);
    expect(res.statusCode).toBe(200);
    const { payments } = res.json();
    expect(payments.counts.paid).toBeGreaterThan(0);
    expect(payments.latest[0]).toMatchObject({ villager: expect.stringMatching(/^[0-9a-f]{8}$/) });
    expect(res.body).not.toMatch(/V-\d{4}/);
  });

  it('l’effacement du compte garde les paiements sous le pseudonyme des commandes', async () => {
    await checkout();
    const res = await req('DELETE', '/api/me', { confirm: 'V-0042' });
    expect(res.statusCode).toBe(200);
    expect(db.prepare("SELECT COUNT(*) AS n FROM payments WHERE villager_id = 'V-0042'").get()).toEqual({ n: 0 });
    const pseudonyms = db.prepare('SELECT DISTINCT villager_id FROM payments').all() as { villager_id: string }[];
    expect(pseudonyms.every((r) => r.villager_id.startsWith('E-'))).toBe(true);
  });
});

describe('appels à Stripe (SDK officiel contre le faux Stripe local)', () => {
  it('crée la page, la ferme, rembourse, et vérifie les webhooks qu’il signe', async () => {
    const { createFakeStripe, sign } = await import('../../mocks/stripe-test/server.mjs');
    const fake = createFakeStripe({ webhookUrl: 'http://localhost:1/inutile', webhookSecret: SECRET, publicUrl: 'http://localhost:12199' });
    await new Promise<void>((resolve) => fake.listen(12199, resolve));
    try {
      const real = createStripeProvider({ secretKey: 'sk_test_unitaires', webhookSecret: SECRET, apiBase: 'http://localhost:12199' });
      const page = await real.createCheckout({
        paymentId: 'P-abc',
        lines: [{ name: 'Baguette', unitBells: 173, quantity: 2 }],
        successUrl: 'http://localhost:5173/paiement/P-abc',
        cancelUrl: 'http://localhost:5173/paiement/P-abc?annule=1',
        expiresAt: Math.floor(Date.now() / 1000) + 31 * 60,
      });
      expect(page.sessionId).toMatch(/^cs_test_/);
      expect(page.url).toBe(`http://localhost:12199/c/pay/${page.sessionId}`);
      await expect(real.refund('pi_x', 'refund-P-abc')).resolves.toBeUndefined();
      await real.expireCheckout(page.sessionId);
      await expect(real.expireCheckout(page.sessionId)).rejects.toThrow(/status of open/);

      const payload = JSON.stringify(stripeEvent('checkout.session.completed', { id: page.sessionId }));
      expect(real.verify(payload, sign(payload, SECRET)).type).toBe('checkout.session.completed');
      expect(() => real.verify(payload, sign(payload, 'whsec_autre'))).toThrow();
      expect(() => real.verify(payload, undefined)).toThrow(/absent/);
    } finally {
      fake.close();
    }
  });
});
