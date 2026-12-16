import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed } from '../src/db/seed.js';
import { createAuthService } from '../src/services/auth.js';
import { createConsentService } from '../src/services/consents.js';
import { createEventForwarder } from '../src/services/forwarder.js';
import { createPseudonymizer } from '../src/services/pseudonyms.js';

let db: DB;
let app: ReturnType<typeof buildApp>;
let manager = '';
let employee = '';
let villager = '';

const event = (over: Record<string, unknown> = {}) => ({
  type: 'product_viewed',
  session_id: 's1',
  occurred_at: '2026-12-02T09:00:00Z',
  user_id: 'V-0042',
  product_id: 'FS-0001',
  ...over,
});

async function signIn(id: string, pin: string) {
  await app.inject({ method: 'POST', url: '/api/auth/choose-pin', payload: { id, pin, pinConfirm: pin } });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { id, pin } });
  return `fs_session=${res.cookies.find((x) => x.name === 'fs_session')!.value}`;
}
const get = (url: string, cookie = manager) => app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  // Petit historique maîtrisé : FS-0001 se vend le plus, FS-0002 seulement il y a longtemps
  db.prepare(
    `INSERT INTO orders (id, villager_id, order_number, ordered_at) VALUES
     ('O-1', 'V-0042', 1, '2026-06-01'), ('O-2', 'V-0042', 2, '2026-10-20'), ('O-3', 'V-0043', 1, '2026-10-31')`,
  ).run();
  db.prepare(
    `INSERT INTO order_lines (order_id, product_id, quantity) VALUES
     ('O-1', 'FS-0002', 9), ('O-2', 'FS-0001', 3), ('O-3', 'FS-0001', 2), ('O-3', 'FS-0003', 1)`,
  ).run();
  const auth = createAuthService(db);
  auth.ensureStaffAccounts([
    { id: 'S-0001', pin: '4826' },
    { id: 'S-0002', pin: '1357', staffRole: 'employee' },
  ]);
  app = buildApp(db, { auth });
  await app.ready();
  manager = await signIn('S-0001', '4826');
  employee = await signIn('S-0002', '1357');
  villager = await signIn('V-0042', '2580');
  createConsentService(db).set('V-0042', { personalization: true, analytics: true });
});

afterAll(async () => {
  await app.close();
});

describe('accès au back-office', () => {
  it('est réservé à l’équipe de Nook, et l’employé ne voit que « Ventes et stock »', async () => {
    expect((await get('/api/admin/sales', '')).statusCode).toBe(401);
    expect((await get('/api/admin/sales', villager)).json().error).toBe('staff_only');

    expect((await get('/api/admin/sales', employee)).statusCode).toBe(200);
    for (const url of ['/api/admin/villagers', '/api/admin/flow', '/api/admin/recommendations']) {
      const res = await get(url, employee);
      expect(res.statusCode, url).toBe(403);
      expect(res.json().error).toBe('role_forbidden');
      expect((await get(url, manager)).statusCode, url).toBe(200);
    }
  });

  it('donne le rôle au site avec le compte', async () => {
    const me = await get('/api/auth/me', employee);
    expect(me.json().account).toEqual({ id: 'S-0002', role: 'staff', staffRole: 'employee' });
  });
});

describe('ventes et stock', () => {
  it('compte les ventes sur la période, à partir du dernier jour de l’historique', async () => {
    const recent = (await get('/api/admin/sales?period=30')).json();
    expect(recent).toMatchObject({ period: '30', to: '2026-10-31', from: '2026-10-01' });
    expect(recent.totals).toMatchObject({ orders: 2, units: 6 });
    expect(recent.best.map((p: { id: string; units: number }) => [p.id, p.units])).toEqual([
      ['FS-0001', 5],
      ['FS-0003', 1],
    ]);
    const all = (await get('/api/admin/sales?period=all')).json();
    expect(all.best[0]).toMatchObject({ id: 'FS-0002', units: 9 });
    expect(all.totals.orders).toBe(3);
  });

  it('montre les pires ventes parmi les produits en stock, le stock bas et les ruptures', async () => {
    const body = (await get('/api/admin/sales')).json();
    expect(body.worst).toHaveLength(10);
    expect(body.worst.every((p: { units: number; stock: number }) => p.units === 0 && p.stock > 0)).toBe(true);
    expect(body.lowStock.every((p: { stock: number }) => p.stock > 0 && p.stock <= body.lowStockThreshold)).toBe(true);
    expect(body.outOfStock.length).toBeGreaterThan(0);
    expect(body.reportedCount).toBe(0); // rien n'a encore été signalé au service
  });
});

describe('ruptures signalées au service de recommandation', () => {
  it('signale chaque produit à 0 une seule fois, puis son retour en stock', async () => {
    const sent: { url: string; body: unknown }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    const forwarder = createEventForwarder(db, { baseUrl: 'http://reco', fetchImpl: fakeFetch });
    const zero = (db.prepare('SELECT COUNT(*) AS n FROM products WHERE stock <= 0').get() as { n: number }).n;

    // Jusqu'à 50 par passage : on vide la file
    while ((await forwarder.syncStock()) && sent.length < zero) {
      /* passage suivant */
    }
    expect(sent).toHaveLength(zero);
    expect(sent[0].body).toEqual({ stock: 0 });
    expect(await forwarder.syncStock()).toBe(true);
    expect(sent).toHaveLength(zero); // rien n'est renvoyé

    const back = sent[0].url.split('/').pop()!;
    db.prepare('UPDATE products SET stock = 4 WHERE id = ?').run(back);
    await forwarder.syncStock();
    expect(sent.at(-1)).toEqual({ url: `http://reco/stock/${back}`, body: { stock: 4 } });

    const body = (await get('/api/admin/sales')).json();
    expect(body.reportedCount).toBe(body.outOfStock.length);
    db.prepare('UPDATE products SET stock = 0 WHERE id = ?').run(back);
  });
});

describe('données d’un villageois, sous pseudonyme', () => {
  it('ne montre jamais l’identifiant, et retrouve le villageois par son pseudonyme', async () => {
    await app.inject({ method: 'POST', url: '/api/events', payload: { events: [event(), event({ type: 'search_performed', product_id: undefined, query: 'milk' })] } });
    const list = await get('/api/admin/villagers');
    expect(list.body).not.toMatch(/V-\d{4}/);
    const pseudo = createPseudonymizer(db).pseudonym('V-0042');
    expect(pseudo).toMatch(/^[0-9a-f]{8}$/);
    expect(list.json().items[0]).toMatchObject({ pseudonym: pseudo, orders: 2, events: 2 });
    expect((await get(`/api/admin/villagers?q=${pseudo.slice(0, 4)}`)).json().items.map((v: { pseudonym: string }) => v.pseudonym)).toContain(pseudo);

    const detail = await get(`/api/admin/villagers/${pseudo}`);
    expect(detail.body).not.toMatch(/V-0042/);
    expect(detail.json()).toMatchObject({
      pseudonym: pseudo,
      account: { onSite: true },
      orders: { count: 2 },
      consents: { personalization: true, analytics: true },
    });
    expect(detail.json().events.latest[0]).toMatchObject({ type: 'search_performed', query: 'milk', user_id: `pseudonyme ${pseudo}`, status: 'pending' });
    expect(detail.json().events.byType).toContainEqual({ type: 'product_viewed', sent: 0, pending: 1, refused: 0, site: 0 });

    expect((await get('/api/admin/villagers/00000000')).statusCode).toBe(404);
    expect((await get('/api/admin/villagers/V-0042')).statusCode).toBe(404); // l'identifiant ne marche pas à la place du pseudonyme
  });

  it('garde le même pseudonyme d’un démarrage à l’autre (clé gardée en base)', () => {
    expect(createPseudonymizer(db).pseudonym('V-0042')).toBe(createPseudonymizer(db).pseudonym('V-0042'));
    const other = openDb(':memory:');
    expect(createPseudonymizer(other).pseudonym('V-0042')).not.toBe(createPseudonymizer(db).pseudonym('V-0042'));
  });
});

describe('flux de données et recommandations', () => {
  it('compte les événements reçus, en attente et refusés, et peut exclure les sessions simulées', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/events',
      payload: { events: [event({ simulated: true, session_id: 'sim-1' }), { type: 'inconnu', session_id: 's', occurred_at: '2026-12-02T09:00:00Z' }] },
    });
    const real = (await get('/api/admin/flow')).json();
    const all = (await get('/api/admin/flow?simulated=include')).json();
    expect(all.totals.received).toBe(real.totals.received + 1);
    expect(real.totals.rejectedBySite).toBeGreaterThan(0);
    expect(real.siteRejections[0]).toMatchObject({ type: 'inconnu', reason: 'type inconnu : inconnu' });
    expect(real.hourly).toHaveLength(24);
    expect(real.byType.find((t: { type: string }) => t.type === 'product_viewed').pending).toBeGreaterThan(0);
  });

  it('calcule le taux de clic par fonctionnalité et liste toutes les fonctions suivies, même jamais utilisées', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/events',
      payload: {
        events: [
          event({ type: 'recommendation_shown', feature: 'popular', product_ids: ['FS-0001', 'FS-0002', 'FS-0003', 'FS-0004'], product_id: undefined }),
          event({ type: 'recommendation_clicked', feature: 'popular', position: 2 }),
          event({ type: 'recommendation_dismissed', feature: 'popular', position: 3 }),
          event({ type: 'cart_item_added', quantity: 1, source: 'recommendation' }),
          event({ type: 'feature_used', feature_name: 'search', product_id: undefined }),
        ],
      },
    });
    const body = (await get('/api/admin/recommendations')).json();
    expect(body.features.find((f: { feature: string }) => f.feature === 'popular')).toEqual({
      feature: 'popular',
      blocks: 1,
      shown: 4,
      clicked: 1,
      dismissed: 1,
      clickRate: 25,
    });
    expect(body.features.find((f: { feature: string }) => f.feature === 'buy_again').clickRate).toBeNull();
    expect(body.adds).toContainEqual({ source: 'recommendation', adds: 1, units: 1 });
    expect(body.usage).toHaveLength(7);
    expect(body.usage.find((u: { name: string }) => u.name === 'search')).toMatchObject({ uses: 1, sessions: 1, villagers: 1 });
    expect(body.usage.find((u: { name: string }) => u.name === 'replace_by')).toMatchObject({ uses: 0 });
    expect(body.simulatedSessions).toBe(1);
  });
});
