import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed } from '../src/db/seed.js';
import { createAuthService } from '../src/services/auth.js';
import { createLiveHub } from '../src/services/live.js';
import type { PaymentProvider } from '../src/services/stripe.js';

let db: DB;
let app: ReturnType<typeof buildApp>;
const live = createLiveHub({ backofficeDelayMs: 10 });
const cookies: Record<string, string> = {};
const provider: PaymentProvider = {
  async createCheckout() {
    return { sessionId: 'cs_shared', url: 'https://checkout.stripe.com/c/pay/cs_shared' };
  },
  async expireCheckout() {},
  async refund() {},
  verify() {
    throw new Error('non utilisé');
  },
};

const as = (who: string) => ({
  get: (url: string) => app.inject({ method: 'GET', url, headers: { cookie: cookies[who] } }),
  post: (url: string, payload: object = {}) => app.inject({ method: 'POST', url, payload, headers: { cookie: cookies[who] } }),
  del: (url: string, payload?: object) => app.inject({ method: 'DELETE', url, payload, headers: { cookie: cookies[who] } }),
});

async function signIn(id: string, pin = '2580') {
  await app.inject({ method: 'POST', url: '/api/auth/choose-pin', payload: { id, pin, pinConfirm: pin } });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { id, pin } });
  cookies[id] = `fs_session=${res.cookies.find((c) => c.name === 'fs_session')!.value}`;
}

const lines = async (who: string) =>
  ((await as(who).get('/api/cart')).json().lines as { product: { id: string }; quantity: number; addedBy: string | null }[]).map((l) => [
    l.product.id,
    l.quantity,
    l.addedBy,
  ]);

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  db.prepare('UPDATE products SET stock = 50').run();
  const auth = createAuthService(db);
  auth.ensureStaffAccounts([{ id: 'S-0001', pin: '4826' }]);
  app = buildApp(db, { auth, live, payment: { provider } });
  await app.ready();
  for (const id of ['V-0042', 'V-0043', 'V-0044', 'V-0045', 'V-0046', 'V-0047', 'V-0048']) await signIn(id);
  await signIn('S-0001', '4826');
});

afterAll(async () => {
  await app.close();
  db.close();
});

beforeEach(async () => {
  for (const id of ['V-0042', 'V-0043', 'V-0044', 'V-0045', 'V-0046', 'V-0047', 'V-0048']) {
    await as(id).post('/api/shared-cart/leave');
    await as(id).del('/api/cart');
  }
  vi.restoreAllMocks();
});

describe('ouvrir et rejoindre un panier partagé', () => {
  it('donne un code de 6 caractères lisibles ; on le rejoint même tapé en minuscules avec des espaces', async () => {
    const opened = (await as('V-0042').post('/api/shared-cart')).json().shared;
    expect(opened).toMatchObject({ owner: 'V-0042', members: [], role: 'owner' });
    expect(opened.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);

    const typed = `${opened.code.slice(0, 3).toLowerCase()} ${opened.code.slice(3)}`;
    const joined = (await as('V-0043').post('/api/shared-cart/join', { code: typed })).json().shared;
    expect(joined).toMatchObject({ owner: 'V-0042', members: ['V-0043'], role: 'member', code: opened.code });
    expect((await as('V-0042').get('/api/shared-cart')).json().shared.members).toEqual(['V-0043']);
  });

  it('refuse un code inconnu, son propre panier, un second partage, un panier plein ; réservé aux villageois', async () => {
    const { code } = (await as('V-0042').post('/api/shared-cart')).json().shared;
    expect((await as('V-0043').post('/api/shared-cart/join', { code: 'ZZZZZZ' })).json().error).toBe('unknown_code');
    expect((await as('V-0042').post('/api/shared-cart/join', { code })).json().error).toBe('own_cart');
    await as('V-0043').post('/api/shared-cart/join', { code });
    expect((await as('V-0043').post('/api/shared-cart')).json().error).toBe('already_member');
    for (const id of ['V-0044', 'V-0045', 'V-0046']) await as(id).post('/api/shared-cart/join', { code });
    const full = await as('V-0047').post('/api/shared-cart/join', { code });
    expect(full.statusCode).toBe(409);
    expect(full.json().error).toBe('cart_full');
    expect((await as('S-0001').get('/api/shared-cart')).statusCode).toBe(403);
  });
});

describe('remplir le panier à plusieurs', () => {
  it('les ajouts d’un invité vont dans le panier du créateur, avec son nom ; les deux voient le même panier', async () => {
    const { code } = (await as('V-0042').post('/api/shared-cart')).json().shared;
    await as('V-0042').post('/api/cart/items', { productId: 'FS-0001', quantity: 1 });
    await as('V-0043').post('/api/cart/items', { productId: 'FS-0003', quantity: 2 }); // son propre panier, avant de rejoindre
    await as('V-0043').post('/api/shared-cart/join', { code });
    await as('V-0043').post('/api/cart/items', { productId: 'FS-0002', quantity: 2 });

    expect(await lines('V-0042')).toEqual([
      ['FS-0001', 1, null],
      ['FS-0002', 2, 'V-0043'],
    ]);
    expect(await lines('V-0043')).toEqual(await lines('V-0042'));

    // En quittant le partage, l'invité retrouve son propre panier, intact.
    await as('V-0043').post('/api/shared-cart/leave');
    expect(await lines('V-0043')).toEqual([['FS-0003', 2, null]]);
    expect((await lines('V-0042')).length).toBe(2);
  });

  it('chaque modification est poussée en direct à tous les membres', async () => {
    const sent = vi.spyOn(live, 'cart');
    const { code } = (await as('V-0042').post('/api/shared-cart')).json().shared;
    await as('V-0043').post('/api/shared-cart/join', { code });
    expect(sent).toHaveBeenLastCalledWith(['V-0042', 'V-0043'], { by: 'V-0043', change: 'members' });
    await as('V-0043').post('/api/cart/items', { productId: 'FS-0001' });
    expect(sent).toHaveBeenLastCalledWith(['V-0042', 'V-0043'], { by: 'V-0043', change: 'items' });
    await as('V-0042').del('/api/cart/items/FS-0001');
    expect(sent).toHaveBeenLastCalledWith(['V-0042', 'V-0043'], { by: 'V-0042', change: 'items' });
  });

  it('un panier non partagé ne pousse rien', async () => {
    const sent = vi.spyOn(live, 'cart');
    await as('V-0048').post('/api/cart/items', { productId: 'FS-0001' });
    expect(sent).not.toHaveBeenCalled();
  });
});

describe('payer et arrêter', () => {
  it('seul le créateur paie ; l’invité reçoit une explication', async () => {
    const { code } = (await as('V-0042').post('/api/shared-cart')).json().shared;
    await as('V-0043').post('/api/shared-cart/join', { code });
    await as('V-0043').post('/api/cart/items', { productId: 'FS-0001', quantity: 2 });
    const refused = await as('V-0043').post('/api/checkout', {});
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ error: 'shared_cart_member', message: 'Ce panier partagé sera payé par V-0042, qui l’a créé.' });
    expect((await as('V-0042').post('/api/checkout', {})).statusCode).toBe(201);
  });

  it('le créateur arrête le partage : chacun retrouve son panier, tous sont prévenus', async () => {
    const sent = vi.spyOn(live, 'cart');
    const { code } = (await as('V-0042').post('/api/shared-cart')).json().shared;
    await as('V-0043').post('/api/shared-cart/join', { code });
    await as('V-0042').post('/api/shared-cart/leave');
    expect(sent).toHaveBeenLastCalledWith(['V-0042', 'V-0043'], { by: 'V-0042', change: 'closed' });
    expect((await as('V-0043').get('/api/shared-cart')).json().shared).toBeNull();
    expect((await as('V-0043').post('/api/shared-cart/join', { code })).json().error).toBe('unknown_code');
  });

  it('effacement d’un invité : il quitte le partage et ses lignes ne portent plus son identifiant', async () => {
    const { code } = (await as('V-0042').post('/api/shared-cart')).json().shared;
    await as('V-0046').post('/api/shared-cart/join', { code });
    await as('V-0046').post('/api/cart/items', { productId: 'FS-0005' });
    const erased = await as('V-0046').del('/api/me', { confirm: 'V-0046' });
    expect(erased.statusCode).toBe(200);
    expect((await as('V-0042').get('/api/shared-cart')).json().shared.members).toEqual([]);
    expect(await lines('V-0042')).toEqual([['FS-0005', 1, null]]);
  });
});
