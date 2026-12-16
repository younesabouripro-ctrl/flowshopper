import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseOrders } from '../src/db/csv.js';
import { type DB, openDb } from '../src/db/database.js';
import { ensureOrdersImported, seed, seedOrders } from '../src/db/seed.js';
import { createAuthService } from '../src/services/auth.js';

let db: DB;
let app: ReturnType<typeof buildApp>;
let cookie = '';

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db); // avec l'historique complet
  app = buildApp(db, { auth: createAuthService(db) });
  await app.ready();
  await app.inject({ method: 'POST', url: '/api/auth/choose-pin', payload: { id: 'V-0003', pin: '2580', pinConfirm: '2580' } });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { id: 'V-0003', pin: '2580' } });
  const c = res.cookies.find((x) => x.name === 'fs_session')!;
  cookie = `fs_session=${c.value}`;
});

afterAll(async () => {
  await app.close();
  db.close();
});

describe('import de l’historique', () => {
  it('lit les lignes du CSV', () => {
    const [line] = parseOrders('order_id,user_id,order_number,order_date,product_id,quantity\nO-000001,V-0003,1,2025-11-01,FS-0081,2');
    expect(line).toEqual({ orderId: 'O-000001', villagerId: 'V-0003', orderNumber: 1, orderDate: '2025-11-01', productId: 'FS-0081', quantity: 2 });
  });

  it('importe les 24 835 commandes et 421 220 lignes, une seule fois', () => {
    expect(db.prepare('SELECT COUNT(*) AS n FROM orders').get()).toEqual({ n: 24835 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM order_lines').get()).toEqual({ n: 421220 });
    expect(ensureOrdersImported(db)).toBeNull();
  });

  it('range plusieurs lignes d’une même commande dans une seule commande', () => {
    const mini = openDb(':memory:');
    const n = seedOrders(mini, [
      { orderId: 'O-1', villagerId: 'V-0001', orderNumber: 1, orderDate: '2026-01-01', productId: 'FS-0001', quantity: 1 },
      { orderId: 'O-1', villagerId: 'V-0001', orderNumber: 1, orderDate: '2026-01-01', productId: 'FS-0002', quantity: 3 },
    ]);
    expect(n).toBe(1);
    expect(mini.prepare('SELECT SUM(quantity) AS q FROM order_lines').get()).toEqual({ q: 4 });
    mini.close();
  });
});

describe('mes commandes', () => {
  it('refuse sans connexion', async () => {
    expect((await app.inject('/api/me/orders')).statusCode).toBe(401);
    expect((await app.inject('/api/me/orders/O-000001')).statusCode).toBe(401);
  });

  it('liste les commandes du villageois connecté, la plus récente en premier', async () => {
    const res = await app.inject({ url: '/api/me/orders?limit=5', headers: { cookie } });
    const body = res.json();
    const expected = db.prepare("SELECT COUNT(*) AS n FROM orders WHERE villager_id = 'V-0003'").get() as { n: number };
    expect(body.total).toBe(expected.n);
    expect(body.items).toHaveLength(5);
    const dates = body.items.map((o: { date: string }) => o.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(body.items[0]).toMatchObject({ lineCount: expect.any(Number), itemCount: expect.any(Number), totalBells: expect.any(Number) });
  });

  it('donne le détail d’une de ses commandes, avec les produits', async () => {
    const res = await app.inject({ url: '/api/me/orders/O-000001', headers: { cookie } });
    const order = res.json();
    expect(order.id).toBe('O-000001');
    expect(order.lines[0].product.name).toEqual(expect.any(String));
    const sum = order.lines.reduce((s: number, l: { lineTotalBells: number }) => s + l.lineTotalBells, 0);
    expect(order.totalBells).toBe(sum);
  });

  it('ne montre jamais la commande d’un autre villageois', async () => {
    const other = db.prepare("SELECT id FROM orders WHERE villager_id <> 'V-0003' LIMIT 1").get() as { id: string };
    const res = await app.inject({ url: `/api/me/orders/${other.id}`, headers: { cookie } });
    expect(res.statusCode).toBe(404);
  });
});
