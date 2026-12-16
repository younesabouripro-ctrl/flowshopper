import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed } from '../src/db/seed.js';
import { createAuthService } from '../src/services/auth.js';
import { createEventForwarder } from '../src/services/forwarder.js';

let db: DB;
let app: ReturnType<typeof buildApp>;
let villager = '';
let staff = '';

/** Faux service : garde les préférences reçues, ou tombe en panne. */
const received: { url: string; body: unknown }[] = [];
let serviceDown = false;
const fakeFetch = (async (url: string, init: RequestInit) => {
  if (serviceDown) throw new TypeError('fetch failed');
  received.push({ url, body: JSON.parse(String(init.body)) });
  return new Response(null, { status: 204 });
}) as unknown as typeof fetch;

const pending = (id: string) => (db.prepare('SELECT prefs_pending FROM villagers WHERE id = ?').get(id) as { prefs_pending: number }).prefs_pending;
const call = (method: 'GET' | 'PUT', payload?: object, cookie = villager) =>
  app.inject({ method, url: '/api/me/preferences', payload, headers: cookie ? { cookie } : {} });

async function signIn(id: string, pin: string) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { id, pin } });
  return `fs_session=${res.cookies.find((x) => x.name === 'fs_session')!.value}`;
}

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  const auth = createAuthService(db);
  auth.ensureStaffAccounts([{ id: 'S-0001', pin: '4826' }]);
  const forwarder = createEventForwarder(db, { baseUrl: 'http://reco', fetchImpl: fakeFetch });
  app = buildApp(db, { auth, forwarder });
  await app.ready();
  await app.inject({ method: 'POST', url: '/api/auth/choose-pin', payload: { id: 'V-0002', pin: '2580', pinConfirm: '2580' } });
  villager = await signIn('V-0002', '2580');
  // Le villageois accepte la personnalisation et les statistiques (bandeau RGPD).
  await app.inject({ method: 'PUT', url: '/api/me/consents', payload: { personalization: true, analytics: true }, headers: { cookie: villager } });
  staff = await signIn('S-0001', '4826');
});

afterAll(async () => {
  await app.close();
  db.close();
});

beforeEach(() => {
  received.length = 0;
  serviceDown = false;
});

describe('préférences du villageois', () => {
  it('rend les préférences déjà connues (users.csv) et les choix possibles, tirés du catalogue', async () => {
    const body = (await call('GET')).json();
    expect(body).toMatchObject({ diets: [], allergens: [], favoriteCategories: ['Dairy & Eggs'] });
    expect(body.options.diets).toEqual(['vegetarian', 'vegan', 'gluten_free']);
    expect(body.options.allergens).toEqual(expect.arrayContaining(['milk', 'gluten', 'nuts', 'peanuts']));
    expect(body.options.categories).toHaveLength(16);
  });

  it('enregistre les préférences et les envoie aussitôt au service, au format du contrat', async () => {
    const res = await call('PUT', { diets: ['vegetarian'], allergens: ['nuts', 'nuts'], favoriteCategories: ['Bakery'] });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ diets: ['vegetarian'], allergens: ['nuts'], favoriteCategories: ['Bakery'], synced: true });
    expect(received).toEqual([
      {
        url: 'http://reco/villagers/V-0002/preferences',
        body: { declared_diets: ['vegetarian'], declared_allergens: ['nuts'], favorite_categories: ['Bakery'] },
      },
    ]);
    expect(pending('V-0002')).toBe(0);
    expect((await call('GET')).json()).toMatchObject({ diets: ['vegetarian'], allergens: ['nuts'] });
  });

  it('garde les préférences si le service est en panne, et les envoie au passage suivant', async () => {
    serviceDown = true;
    const res = await call('PUT', { diets: [], allergens: ['milk'], favoriteCategories: [] });
    expect(res.json()).toMatchObject({ allergens: ['milk'], synced: false });
    expect(pending('V-0002')).toBe(1);
    serviceDown = false;
    const forwarder = createEventForwarder(db, { baseUrl: 'http://reco', fetchImpl: fakeFetch });
    expect(await forwarder.syncPreferences()).toBe(true);
    expect(received[0].body).toMatchObject({ declared_allergens: ['milk'] });
    expect(pending('V-0002')).toBe(0);
  });

  it('refuse une valeur inconnue, sans rien changer', async () => {
    const res = await call('PUT', { diets: ['carnivore'], allergens: [], favoriteCategories: [] });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('carnivore');
    expect((await call('PUT', { allergens: 'nuts' })).statusCode).toBe(400);
    expect((await call('GET')).json().allergens).toEqual(['milk']);
  });

  it('est réservé au villageois connecté', async () => {
    expect((await call('GET', undefined, '')).statusCode).toBe(401);
    expect((await call('PUT', { diets: [] }, staff)).statusCode).toBe(401);
  });
});
