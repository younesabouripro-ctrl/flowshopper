import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { ensureVillagerAccounts, seed } from '../src/db/seed.js';
import { createAuthService } from '../src/services/auth.js';
import { createEventForwarder } from '../src/services/forwarder.js';

let db: DB;
let app: ReturnType<typeof buildApp>;
let forwarder: ReturnType<typeof createEventForwarder>;

/** Faux service de recommandation : garde les requêtes reçues, ou tombe en panne. */
const received: { method: string; url: string }[] = [];
let serviceDown = false;
const fakeFetch = (async (url: string, init: RequestInit) => {
  if (serviceDown) throw new TypeError('fetch failed');
  received.push({ method: init.method ?? 'GET', url });
  if (url.endsWith('/events')) return new Response(JSON.stringify({ accepted: 1, rejected: [] }), { status: 202 });
  return new Response(null, { status: 204 });
}) as unknown as typeof fetch;

const count = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const event = (over: Record<string, unknown> = {}) => ({
  type: 'product_viewed',
  session_id: 's1',
  occurred_at: '2026-12-02T09:00:00Z',
  user_id: 'V-0042',
  product_id: 'FS-0001',
  ...over,
});

async function signIn(id: string, pin = '2580') {
  await app.inject({ method: 'POST', url: '/api/auth/choose-pin', payload: { id, pin, pinConfirm: pin } });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { id, pin } });
  return `fs_session=${res.cookies.find((x) => x.name === 'fs_session')!.value}`;
}
const as = (cookie: string) => ({ headers: { cookie } });

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  db.prepare("INSERT INTO orders (id, villager_id, order_number, ordered_at) VALUES ('O-900001', 'V-0042', 1, '2026-11-01'), ('O-900002', 'V-0042', 2, '2026-11-08')").run();
  db.prepare("INSERT INTO order_lines (order_id, product_id, quantity) VALUES ('O-900001', 'FS-0001', 2), ('O-900002', 'FS-0002', 1)").run();
  const auth = createAuthService(db);
  auth.ensureStaffAccounts([{ id: 'S-0001', pin: '4826' }]);
  forwarder = createEventForwarder(db, { baseUrl: 'http://reco', fetchImpl: fakeFetch });
  app = buildApp(db, { auth, forwarder });
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  received.length = 0;
  serviceDown = false;
});

describe('« Mes données » : ce que le site garde', () => {
  it('est réservé au villageois connecté', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/me/data' })).statusCode).toBe(401);
    const staff = await signIn('S-0001', '4826');
    expect((await app.inject({ method: 'GET', url: '/api/me/data', ...as(staff) })).statusCode).toBe(401);
  });

  it('montre le compte, les choix, les préférences, les commandes et les derniers événements, avec ce qui est partagé', async () => {
    const cookie = await signIn('V-0042');
    await app.inject({ method: 'PUT', url: '/api/me/consents', payload: { personalization: true, analytics: true }, ...as(cookie) });
    await app.inject({ method: 'POST', url: '/api/events', payload: { events: [event(), event({ type: 'search_performed', product_id: undefined, query: 'milk' })] } });
    await forwarder.flushOnce();
    await app.inject({
      method: 'POST',
      url: '/api/events',
      payload: { events: [event({ type: 'feature_used', product_id: undefined, feature_name: 'search' }), event({ product_id: 'FS-0002' })] },
    });

    const res = await app.inject({ method: 'GET', url: '/api/me/data', ...as(cookie) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.account.id).toBe('V-0042');
    expect(body.orders).toBe(2);
    expect(body.consents).toMatchObject({ personalization: true, analytics: true });
    expect(body.preferences).toHaveProperty('diets');
    expect(body.events).toMatchObject({ total: 4, sentToService: 2, pending: 1, siteOnly: 1 });
    // Le plus récent d'abord, avec le nom du produit et ce qui a été partagé
    expect(body.events.latest.map((e: { type: string; sharing: string }) => [e.type, e.sharing])).toEqual([
      ['product_viewed', 'pending'],
      ['feature_used', 'site'],
      ['search_performed', 'sent'],
      ['product_viewed', 'sent'],
    ]);
    expect(body.events.latest[1].detail).toBe('search');
    expect(body.events.latest[2].detail).toBe('milk');
    expect(body.events.latest[3].productName).toBeTruthy();
  });
});

describe('effacement du compte', () => {
  it('demande de retaper son identifiant, et n’efface rien sinon', async () => {
    const cookie = await signIn('V-0042');
    const res = await app.inject({ method: 'DELETE', url: '/api/me', payload: { confirm: 'V-0043' }, ...as(cookie) });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'confirmation_required', message: 'Pour confirmer, tapez votre identifiant V-0042.' });
    expect(count("SELECT COUNT(*) AS n FROM accounts WHERE id = 'V-0042'")).toBe(1);
  });

  it('efface tout, garde les commandes sans l’identité, et prévient le service de recommandation', async () => {
    const cookie = await signIn('V-0042');
    await app.inject({ method: 'POST', url: '/api/cart/items', payload: { productId: 'FS-0001', quantity: 1 }, ...as(cookie) });
    const res = await app.inject({ method: 'DELETE', url: '/api/me', payload: { confirm: 'v-0042' }, ...as(cookie) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ erased: true, ordersKept: 2, serviceDone: true });
    expect(received).toContainEqual({ method: 'DELETE', url: 'http://reco/villagers/V-0042' });

    for (const sql of [
      "SELECT COUNT(*) AS n FROM accounts WHERE id = 'V-0042'",
      "SELECT COUNT(*) AS n FROM sessions WHERE account_id = 'V-0042'",
      "SELECT COUNT(*) AS n FROM villagers WHERE id = 'V-0042'",
      "SELECT COUNT(*) AS n FROM consents WHERE account_id = 'V-0042'",
      "SELECT COUNT(*) AS n FROM cart_items WHERE account_id = 'V-0042'",
      "SELECT COUNT(*) AS n FROM events WHERE user_id = 'V-0042'",
      "SELECT COUNT(*) AS n FROM orders WHERE villager_id = 'V-0042'",
      'SELECT COUNT(*) AS n FROM erasures',
    ]) {
      expect(count(sql), sql).toBe(0);
    }
    // Les ventes restent justes, sous un pseudonyme aléatoire sans lien avec V-0042
    const kept = db.prepare("SELECT DISTINCT villager_id AS id FROM orders WHERE id IN ('O-900001', 'O-900002')").all() as { id: string }[];
    expect(kept).toHaveLength(1);
    expect(kept[0].id).toMatch(/^E-[0-9a-f]{8}$/);

    // Déconnecté, et le compte ne revient ni à la connexion ni au redémarrage
    expect(res.cookies.find((c) => c.name === 'fs_session')?.value).toBe('');
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', ...as(cookie) })).statusCode).toBe(401);
    ensureVillagerAccounts(db);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { id: 'V-0042', pin: '2580' } });
    expect(login.json().error).toBe('unknown_account');
  });

  it('garde la demande si le service est en panne, et la transmet au passage suivant', async () => {
    const cookie = await signIn('V-0050');
    serviceDown = true;
    const res = await app.inject({ method: 'DELETE', url: '/api/me', payload: { confirm: 'V-0050' }, ...as(cookie) });
    expect(res.json()).toMatchObject({ erased: true, serviceDone: false });
    expect(count("SELECT COUNT(*) AS n FROM erasures WHERE villager_id = 'V-0050'")).toBe(1);

    serviceDown = false;
    expect(await forwarder.syncErasures()).toBe(true);
    expect(received).toContainEqual({ method: 'DELETE', url: 'http://reco/villagers/V-0050' });
    expect(count('SELECT COUNT(*) AS n FROM erasures')).toBe(0);
  });

  it('ne redonne jamais l’identifiant d’un compte effacé', async () => {
    const signup = async () => {
      const res = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { pin: '2580', pinConfirm: '2580' } });
      return { id: res.json().account.id as string, cookie: `fs_session=${res.cookies.find((x) => x.name === 'fs_session')!.value}` };
    };
    const first = await signup();
    await app.inject({ method: 'DELETE', url: '/api/me', payload: { confirm: first.id }, ...as(first.cookie) });
    const second = await signup();
    expect(Number(second.id.slice(2))).toBe(Number(first.id.slice(2)) + 1);
  });
});
