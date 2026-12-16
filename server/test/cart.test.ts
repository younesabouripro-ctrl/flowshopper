import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed } from '../src/db/seed.js';
import { createAuthService } from '../src/services/auth.js';

let db: DB;
let app: ReturnType<typeof buildApp>;
let cookie = '';
let staffCookie = '';
let outOfStock = '';
let lowStock = { id: '', stock: 0 };

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, c = cookie) =>
  app.inject({ method, url, payload, headers: c ? { cookie: c } : {} });

async function signIn(id: string, pin: string) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { id, pin } });
  return `fs_session=${res.cookies.find((x) => x.name === 'fs_session')!.value}`;
}

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  const auth = createAuthService(db);
  auth.ensureStaffAccounts([{ id: 'S-0001', pin: '4826' }]);
  app = buildApp(db, { auth });
  await app.ready();
  await app.inject({ method: 'POST', url: '/api/auth/choose-pin', payload: { id: 'V-0042', pin: '2580', pinConfirm: '2580' } });
  cookie = await signIn('V-0042', '2580');
  // Le villageois accepte la personnalisation et les statistiques (bandeau RGPD).
  await app.inject({ method: 'PUT', url: '/api/me/consents', payload: { personalization: true, analytics: true }, headers: { cookie: cookie } });
  staffCookie = await signIn('S-0001', '4826');
  outOfStock = (db.prepare('SELECT id FROM products WHERE stock = 0 LIMIT 1').get() as { id: string }).id;
  lowStock = db.prepare('SELECT id, stock FROM products WHERE stock BETWEEN 2 AND 9 LIMIT 1').get() as typeof lowStock;
});

afterAll(async () => {
  await app.close();
  db.close();
});

describe('panier', () => {
  it('est vide au départ', async () => {
    expect((await req('GET', '/api/cart')).json()).toEqual({ lines: [], itemCount: 0, totalBells: 0 });
  });

  it('ajoute, cumule les quantités et calcule le total', async () => {
    await req('POST', '/api/cart/items', { productId: 'FS-0001' });
    const res = await req('POST', '/api/cart/items', { productId: 'FS-0001', quantity: 2 });
    const cart = res.json();
    expect(cart.lines).toHaveLength(1);
    expect(cart.lines[0].quantity).toBe(3);
    expect(cart.itemCount).toBe(3);
    expect(cart.totalBells).toBe(cart.lines[0].product.priceBells * 3);
  });

  it('change la quantité, retire un produit avec 0 ou DELETE, puis vide le panier', async () => {
    await req('POST', '/api/cart/items', { productId: 'FS-0002' });
    expect((await req('PUT', '/api/cart/items/FS-0001', { quantity: 1 })).json().itemCount).toBe(2);
    expect((await req('PUT', '/api/cart/items/FS-0002', { quantity: 0 })).json().lines).toHaveLength(1);
    expect((await req('DELETE', '/api/cart/items/FS-0001')).json().lines).toHaveLength(0);
    await req('POST', '/api/cart/items', { productId: 'FS-0003' });
    expect((await req('DELETE', '/api/cart')).json().itemCount).toBe(0);
  });

  it('refuse un produit en rupture, ou plus que le stock', async () => {
    const out = await req('POST', '/api/cart/items', { productId: outOfStock });
    expect(out.statusCode).toBe(409);
    expect(out.json()).toMatchObject({ error: 'out_of_stock', available: 0 });

    const tooMany = await req('PUT', `/api/cart/items/${lowStock.id}`, { quantity: lowStock.stock + 1 });
    expect(tooMany.statusCode).toBe(409);
    expect(tooMany.json()).toMatchObject({ error: 'not_enough_stock', available: lowStock.stock });
    expect((await req('PUT', `/api/cart/items/${lowStock.id}`, { quantity: lowStock.stock })).statusCode).toBe(200);
  });

  it('plafonne à 99 exemplaires par produit', async () => {
    const big = db.prepare('SELECT id FROM products WHERE stock > 99 LIMIT 1').get() as { id: string } | undefined;
    if (!big) return; // aucun produit n'a ce stock dans le catalogue
    expect((await req('PUT', `/api/cart/items/${big.id}`, { quantity: 100 })).json()).toMatchObject({ available: 99 });
  });

  it('refuse les données invalides', async () => {
    expect((await req('POST', '/api/cart/items', { productId: 'FS-9999' })).json().error).toBe('product_not_found');
    expect((await req('POST', '/api/cart/items', {})).json().error).toBe('invalid_product');
    expect((await req('POST', '/api/cart/items', { productId: 'FS-0001', quantity: 0 })).json().error).toBe('invalid_quantity');
    expect((await req('PUT', '/api/cart/items/FS-0001', { quantity: 1.5 })).json().error).toBe('invalid_quantity');
  });

  it('demande d’être connecté, et le réserve aux villageois', async () => {
    expect((await req('GET', '/api/cart', undefined, '')).statusCode).toBe(401);
    expect((await req('POST', '/api/cart/items', { productId: 'FS-0001' }, '')).statusCode).toBe(401);
    expect((await req('GET', '/api/cart', undefined, staffCookie)).statusCode).toBe(403);
  });
});

describe('événements du panier', () => {
  it('accepte cart_item_added et refuse une quantité invalide', async () => {
    const base = { session_id: 's', occurred_at: new Date().toISOString(), user_id: 'V-0042' };
    const res = await app.inject({
      method: 'POST',
      url: '/api/events',
      payload: {
        events: [
          { ...base, type: 'cart_item_added', product_id: 'FS-0001', quantity: 2, source: 'catalog' },
          { ...base, type: 'cart_item_removed', product_id: 'FS-0001', quantity: 0 },
          { ...base, type: 'cart_item_added', quantity: 1 },
        ],
      },
    });
    expect(res.json()).toMatchObject({ accepted: 1 });
    expect(res.json().rejected.map((r: { reason: string }) => r.reason)).toEqual([
      'quantity doit être un entier positif',
      'product_id manquant pour cart_item_added',
    ]);
  });
});

describe('ajout de plusieurs produits (panier habituel)', () => {
  it('ajoute ce qui est disponible et dit pourquoi le reste est sauté', async () => {
    await req('DELETE', '/api/cart');
    const res = await req('POST', '/api/cart/items/batch', {
      items: [{ productId: 'FS-0001' }, { productId: outOfStock }, { productId: 'FS-0002', quantity: 2 }],
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.added).toEqual([{ productId: 'FS-0001', quantity: 1 }, { productId: 'FS-0002', quantity: 2 }]);
    expect(body.skipped).toEqual([expect.objectContaining({ productId: outOfStock, code: 'out_of_stock' })]);
    expect(body.cart.itemCount).toBe(3);
  });

  it('refuse une liste vide ou trop longue, et l’équipe de Nook', async () => {
    for (const items of [[], Array.from({ length: 21 }, () => ({ productId: 'FS-0001' }))]) {
      expect((await req('POST', '/api/cart/items/batch', { items })).statusCode).toBe(400);
    }
    expect((await req('POST', '/api/cart/items/batch', { items: [{ productId: 'FS-0001' }] }, staffCookie)).statusCode).toBe(403);
  });
});
