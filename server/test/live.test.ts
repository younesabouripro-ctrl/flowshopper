import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed } from '../src/db/seed.js';
import { createAuthService } from '../src/services/auth.js';
import { createConsentService } from '../src/services/consents.js';
import { createLiveHub } from '../src/services/live.js';

let db: DB;
let app: ReturnType<typeof buildApp>;
let villager = '';
let other = '';
let staff = '';
const live = createLiveHub({ backofficeDelayMs: 30 });

type Socket = Awaited<ReturnType<ReturnType<typeof buildApp>['injectWS']>>;
interface Message {
  type: string;
  data: Record<string, unknown>;
}

/** Ouvre une connexion et garde les messages reçus. */
async function connect(cookie = '') {
  const messages: Message[] = [];
  const ws: Socket = await app.injectWS('/ws', cookie ? { headers: { cookie } } : {}, {
    onInit: (socket) => socket.on('message', (raw: Buffer) => messages.push(JSON.parse(raw.toString()))),
  });
  await waitFor(() => messages.some((m) => m.type === 'hello'));
  return { ws, messages };
}

async function waitFor(check: () => boolean, ms = 1000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('message attendu non reçu');
    await new Promise((r) => setTimeout(r, 10));
  }
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function signIn(id: string, pin: string) {
  await app.inject({ method: 'POST', url: '/api/auth/choose-pin', payload: { id, pin, pinConfirm: pin } });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { id, pin } });
  return `fs_session=${res.cookies.find((x) => x.name === 'fs_session')!.value}`;
}

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  const auth = createAuthService(db);
  auth.ensureStaffAccounts([{ id: 'S-0001', pin: '4826' }]);
  app = buildApp(db, { auth, live });
  await app.ready();
  villager = await signIn('V-0042', '2580');
  other = await signIn('V-0043', '2580');
  staff = await signIn('S-0001', '4826');
  createConsentService(db).set('V-0042', { personalization: true, analytics: true });
});

afterAll(async () => {
  await app.close();
});

describe('temps réel (WebSocket)', () => {
  it('reconnaît le compte de la connexion', async () => {
    const visitor = await connect();
    expect(visitor.messages[0]).toEqual({ type: 'hello', data: { account: null } });
    const v = await connect(villager);
    expect(v.messages[0].data).toEqual({ account: { id: 'V-0042', role: 'villager' } });
    visitor.ws.terminate();
    v.ws.terminate();
  });

  it('envoie le stock à tout le monde, une commande et des suggestions périmées au seul villageois concerné', async () => {
    const visitor = await connect();
    const a = await connect(villager);
    const b = await connect(other);
    expect(live.stock('FS-0001', 0)).toBe(3);
    await waitFor(() => visitor.messages.some((m) => m.type === 'stock:updated'));
    expect(visitor.messages.at(-1)).toEqual({ type: 'stock:updated', data: { product_id: 'FS-0001', stock: 0 } });

    live.orderConfirmed('V-0042', 'O-900001');
    await waitFor(() => a.messages.some((m) => m.type === 'order:confirmed'));
    await pause(30);
    expect(b.messages.some((m) => m.type === 'order:confirmed')).toBe(false);
    for (const c of [visitor, a, b]) c.ws.terminate();
  });

  it('prévient les autres onglets du villageois quand ses préférences ou ses choix changent', async () => {
    const tab = await connect(villager);
    const otherVillager = await connect(other);
    await app.inject({
      method: 'PUT',
      url: '/api/me/preferences',
      payload: { diets: ['vegan'], allergens: [], favoriteCategories: [] },
      headers: { cookie: villager },
    });
    await waitFor(() => tab.messages.some((m) => m.type === 'recommendations:stale'));
    expect(tab.messages.find((m) => m.type === 'recommendations:stale')!.data.features).toContain('buy_again');

    await app.inject({ method: 'PUT', url: '/api/me/consents', payload: { personalization: false, analytics: false }, headers: { cookie: villager } });
    await waitFor(() => tab.messages.filter((m) => m.type === 'recommendations:stale').length === 2);
    expect(otherVillager.messages.some((m) => m.type === 'recommendations:stale')).toBe(false);
    tab.ws.terminate();
    otherVillager.ws.terminate();
  });

  it('rafraîchit le back-office de l’équipe seulement, en regroupant les messages', async () => {
    const team = await connect(staff);
    const v = await connect(villager);
    const batch = (n: number) =>
      Array.from({ length: n }, () => ({ type: 'product_viewed', session_id: 's', occurred_at: '2026-12-04T10:00:00Z', product_id: 'FS-0001' }));
    // 5 lots en rafale : un seul message pour le back-office
    for (let i = 0; i < 5; i++) await app.inject({ method: 'POST', url: '/api/events', payload: { events: batch(3) } });
    await waitFor(() => team.messages.some((m) => m.type === 'backoffice:updated'));
    await pause(80);
    const updates = team.messages.filter((m) => m.type === 'backoffice:updated');
    expect(updates).toHaveLength(1);
    expect(updates[0].data.views).toEqual(expect.arrayContaining(['flow', 'recommendations']));
    expect(v.messages.some((m) => m.type === 'backoffice:updated')).toBe(false);

    live.backoffice('sales');
    await waitFor(() => team.messages.filter((m) => m.type === 'backoffice:updated').length === 2);
    team.ws.terminate();
    v.ws.terminate();
  });

  it('oublie une connexion fermée', async () => {
    await waitFor(() => live.size() === 0); // les connexions des tests précédents sont fermées
    const c = await connect();
    expect(live.size()).toBe(1);
    c.ws.terminate();
    await waitFor(() => live.size() === 0);
  });
});
