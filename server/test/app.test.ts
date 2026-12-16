import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed, seedIfEmpty } from '../src/db/seed.js';

let db: DB;
let app: ReturnType<typeof buildApp>;

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false }); // vrais CSV du sujet
  app = buildApp(db);
  await app.ready();
});

afterAll(async () => {
  await app.close();
  db.close();
});

const event = (over: Record<string, unknown> = {}) => ({
  type: 'product_viewed',
  session_id: 's-1',
  occurred_at: new Date().toISOString(),
  product_id: 'FS-0001',
  ...over,
});

describe('catalogue', () => {
  it('importe les 896 produits du sujet, une seule fois', async () => {
    expect(seedIfEmpty(db)).toBeNull();
    const res = await app.inject('/api/products?limit=5');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.total).toBe(896);
    expect(body.items).toHaveLength(5);
  });

  it('cherche par nom et filtre par catégorie', async () => {
    const res = await app.inject('/api/products?q=baguette&category=Food');
    const body = res.json();
    expect(body.total).toBeGreaterThan(0);
    for (const p of body.items) {
      expect(p.category).toBe('Food');
      expect(`${p.name} ${p.brand} ${p.subcategory}`.toLowerCase()).toContain('baguette');
    }
  });

  it('borne la pagination', async () => {
    const res = await app.inject('/api/products?limit=9999&offset=-3');
    expect(res.json().items).toHaveLength(100);
  });

  it('liste les catégories avec leurs sous-catégories', async () => {
    const cats = (await app.inject('/api/categories')).json();
    const total = cats.reduce((s: number, c: { count: number }) => s + c.count, 0);
    expect(total).toBe(896);
    expect(cats.find((c: { name: string }) => c.name === 'Food').subcategories.length).toBeGreaterThan(0);
  });

  it('renvoie un produit, ou une erreur explicite', async () => {
    const ok = await app.inject('/api/products/FS-0001');
    expect(ok.json().name).toContain('Baguette');
    const missing = await app.inject('/api/products/FS-9999');
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe('product_not_found');
  });

  it('répond au health check', async () => {
    expect((await app.inject('/api/health')).json()).toEqual({ status: 'ok' });
  });
});

describe('événements', () => {
  it('accepte un lot JSON et rejette les événements invalides avec une raison', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/events',
      payload: {
        events: [
          event(),
          event({ type: 'search_performed', product_id: undefined, query: 'pain' }),
          event({ type: 'teleport' }),
          event({ product_id: undefined }),
          event({ occurred_at: 'hier' }),
          event({ session_id: '' }),
          event({ user_id: 42 }),
          event({ simulated: 'oui' }),
          event({ type: 'search_performed' }),
          'pas un objet',
        ],
      },
    });
    expect(res.statusCode).toBe(202);
    const body = res.json();
    expect(body.accepted).toBe(2);
    expect(body.rejected.map((r: { index: number }) => r.index)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    expect(body.rejected[0].reason).toContain('type inconnu');
  });

  it('accepte un lot envoyé par sendBeacon en text/plain', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/events',
      headers: { 'content-type': 'text/plain;charset=UTF-8' },
      payload: JSON.stringify({ events: [event({ simulated: true })] }),
    });
    expect(res.json().accepted).toBe(1);
  });

  it('rejette un corps mal formé ou un lot trop grand', async () => {
    const bad = await app.inject({
      method: 'POST',
      url: '/api/events',
      headers: { 'content-type': 'text/plain' },
      payload: '{pas du json',
    });
    expect(bad.json().accepted).toBe(0);
    const big = await app.inject({
      method: 'POST',
      url: '/api/events',
      payload: { events: Array.from({ length: 101 }, () => event()) },
    });
    expect(big.json().rejected[0].reason).toContain('lot trop grand');
  });

  it('expose les compteurs pour le contrôle', async () => {
    const stats = (await app.inject('/api/events/stats')).json();
    expect(stats.accepted).toBe(3);
    expect(stats.byType.product_viewed).toBe(2);
    expect(stats.rejected).toBeGreaterThanOrEqual(10);
    expect(stats.last.length).toBe(3);
  });
});
