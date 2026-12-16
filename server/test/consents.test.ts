import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed } from '../src/db/seed.js';
import { createAuthService } from '../src/services/auth.js';
import { CONSENT_VERSION, purposeOf } from '../src/services/consents.js';
import { createEventForwarder } from '../src/services/forwarder.js';
import type { RecoClient, RecoFeature, RecoParams } from '../src/services/reco.js';

let db: DB;
let app: ReturnType<typeof buildApp>;
let villager = '';
let other = '';

/** Faux service de recommandation : garde ce qu'il reçoit. */
const sent: { url: string; body: unknown }[] = [];
const fakeFetch = (async (url: string, init: RequestInit) => {
  sent.push({ url, body: JSON.parse(String(init.body)) });
  if (url.endsWith('/events')) return new Response(JSON.stringify({ accepted: 1, rejected: [] }), { status: 202 });
  return new Response(null, { status: 204 });
}) as unknown as typeof fetch;
let forwarder: ReturnType<typeof createEventForwarder>;

const recoCalls: { feature: RecoFeature; params: RecoParams }[] = [];
const rerankCalls: string[] = [];
const stub: RecoClient = {
  enabled: true,
  async recommend(feature, params) {
    recoCalls.push({ feature, params });
    return { ok: true, items: [{ product_id: 'FS-0001', name: '', score: 0.9, reason: 'Populaire.' }] };
  },
  async rerank(userId, ids) {
    rerankCalls.push(userId);
    return ids;
  },
};

const event = (over: Record<string, unknown> = {}) => ({
  type: 'product_viewed',
  session_id: 's1',
  occurred_at: '2026-12-02T09:00:00Z',
  user_id: 'V-0042',
  product_id: 'FS-0001',
  ...over,
});
const consents = (payload: unknown, cookie = villager) =>
  app.inject({ method: 'PUT', url: '/api/me/consents', payload: payload as object, headers: cookie ? { cookie } : {} });
const postEvents = (events: object[]) => app.inject({ method: 'POST', url: '/api/events', payload: { events } });
const count = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;

async function signIn(id: string, pin: string) {
  await app.inject({ method: 'POST', url: '/api/auth/choose-pin', payload: { id, pin, pinConfirm: pin } });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { id, pin } });
  return `fs_session=${res.cookies.find((x) => x.name === 'fs_session')!.value}`;
}

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  forwarder = createEventForwarder(db, { baseUrl: 'http://reco', fetchImpl: fakeFetch });
  app = buildApp(db, { auth: createAuthService(db), reco: stub, forwarder });
  await app.ready();
  villager = await signIn('V-0042', '2580');
  other = await signIn('V-0043', '2580');
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  sent.length = 0;
  recoCalls.length = 0;
  rerankCalls.length = 0;
});

describe('enregistrement des consentements', () => {
  it('demande d’être connecté, refuse un choix incomplet, puis enregistre et relit le choix', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/me/consents' })).statusCode).toBe(401);
    expect((await consents({ personalization: true, analytics: true }, '')).statusCode).toBe(401);

    const before = await app.inject({ method: 'GET', url: '/api/me/consents', headers: { cookie: other } });
    expect(before.json()).toEqual({ decided: false, version: CONSENT_VERSION });

    const bad = await consents({ personalization: 'oui' }, other);
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe('invalid_consents');

    const saved = await consents({ personalization: false, analytics: true }, other);
    expect(saved.json()).toMatchObject({ decided: true, personalization: false, analytics: true, version: CONSENT_VERSION });
    const after = await app.inject({ method: 'GET', url: '/api/me/consents', headers: { cookie: other } });
    expect(after.json()).toMatchObject({ decided: true, personalization: false, analytics: true });
  });

  it('redemande le choix quand le texte du bandeau change de version', async () => {
    await consents({ personalization: true, analytics: false }, other);
    db.prepare("UPDATE consents SET version = '2000-01-01' WHERE account_id = 'V-0043'").run();
    const res = await app.inject({ method: 'GET', url: '/api/me/consents', headers: { cookie: other } });
    expect(res.json().decided).toBe(false);
  });

  it('associe chaque événement à son consentement (la commande n’en demande aucun)', () => {
    expect(purposeOf('product_viewed')).toBe('personalization');
    expect(purposeOf('recommendation_clicked')).toBe('personalization');
    expect(purposeOf('feature_used')).toBe('analytics');
    expect(purposeOf('order_placed')).toBeNull();
  });
});

describe('aucun événement sans le consentement correspondant', () => {
  it('refuse les événements d’un villageois qui n’a rien accepté, sans en garder le contenu', async () => {
    db.prepare("DELETE FROM consents WHERE account_id = 'V-0042'").run();
    const res = await postEvents([event({ query: 'secret' })]);
    expect(res.json().accepted).toBe(0);
    expect(res.json().rejected[0].reason).toContain('personnalisation');
    const raw = (db.prepare('SELECT raw FROM rejected_events ORDER BY id DESC LIMIT 1').get() as { raw: string }).raw;
    expect(JSON.parse(raw)).toEqual({ type: 'product_viewed' });
  });

  it('sépare personnalisation et statistiques', async () => {
    await consents({ personalization: true, analytics: false });
    const usage = event({ type: 'feature_used', feature_name: 'usual_basket_add_all', product_id: undefined });
    const res = await postEvents([event(), usage]);
    expect(res.json().accepted).toBe(1);
    expect(res.json().rejected).toEqual([{ index: 1, reason: 'consentement « statistiques » absent pour V-0042' }]);

    await consents({ personalization: false, analytics: true });
    const res2 = await postEvents([event(), usage]);
    expect(res2.json().accepted).toBe(1);
    expect(res2.json().rejected[0].index).toBe(0);
  });

  it('accepte un visiteur (son choix est appliqué par le navigateur) et refuse une fonctionnalité inconnue', async () => {
    const res = await postEvents([event({ user_id: null }), event({ type: 'feature_used', user_id: null, feature_name: 'magie' })]);
    expect(res.json().accepted).toBe(1);
    expect(res.json().rejected[0].reason).toBe('feature_name inconnu : magie');
  });
});

describe('envoi au service selon le consentement', () => {
  it('n’envoie jamais les statistiques d’usage au service', async () => {
    await consents({ personalization: true, analytics: true });
    db.prepare('UPDATE events SET forwarded_at = ? WHERE forwarded_at IS NULL').run('2026-12-02');
    await postEvents([event(), event({ type: 'feature_used', feature_name: 'search', product_id: undefined })]);
    expect(await forwarder.flushOnce()).toMatchObject({ status: 'sent', sent: 1 });
    const types = (sent.find((s) => s.url.endsWith('/events'))!.body as { events: { type: string }[] }).events.map((e) => e.type);
    expect(types).toEqual(['product_viewed']);
  });

  it('au retrait de la personnalisation, les événements pas encore envoyés ne partent jamais', async () => {
    await consents({ personalization: true, analytics: true });
    await postEvents([event({ product_id: 'FS-0002' }), event({ product_id: 'FS-0003' })]);
    expect(count("SELECT COUNT(*) AS n FROM events WHERE user_id = 'V-0042' AND forwarded_at IS NULL AND type != 'feature_used'")).toBe(2);

    await consents({ personalization: false, analytics: true });
    expect(count("SELECT COUNT(*) AS n FROM events WHERE user_id = 'V-0042' AND forwarded_at IS NULL AND type != 'feature_used'")).toBe(0);
    expect(await forwarder.flushOnce()).toEqual({ status: 'idle' });
  });

  it('garde les préférences sur le site sans consentement, et les envoie dès qu’il est donné', async () => {
    await consents({ personalization: false, analytics: false });
    const prefs = { diets: ['vegan'], allergens: [], favoriteCategories: [] };
    await app.inject({ method: 'PUT', url: '/api/me/preferences', payload: prefs, headers: { cookie: villager } });
    expect(sent.filter((s) => s.url.includes('/preferences'))).toHaveLength(0);

    await consents({ personalization: true, analytics: false });
    const put = sent.find((s) => s.url === 'http://reco/villagers/V-0042/preferences');
    expect(put?.body).toEqual({ declared_diets: ['vegan'], declared_allergens: [], favorite_categories: [] });
  });
});

describe('suggestions sans consentement à la personnalisation', () => {
  it('n’envoie pas l’identifiant, masque les suggestions personnelles et garde « Populaire sur l’île »', async () => {
    await consents({ personalization: false, analytics: false });

    const personal = await app.inject({ method: 'GET', url: '/api/recommendations/buy_again', headers: { cookie: villager } });
    expect(personal.json()).toMatchObject({ items: [], unavailable: 'no_consent' });

    const popular = await app.inject({ method: 'GET', url: '/api/recommendations/popular', headers: { cookie: villager } });
    expect(popular.json().items).toHaveLength(1);
    expect(recoCalls).toEqual([{ feature: 'popular', params: expect.objectContaining({ user_id: undefined }) }]);

    const search = await app.inject({ method: 'GET', url: '/api/products?q=milk', headers: { cookie: villager } });
    expect(search.json().reranked).toBe(false);
    expect(rerankCalls).toHaveLength(0);
  });

  it('personnalise de nouveau une fois le consentement donné', async () => {
    await consents({ personalization: true, analytics: false });
    await app.inject({ method: 'GET', url: '/api/recommendations/buy_again', headers: { cookie: villager } });
    expect(recoCalls[0].params.user_id).toBe('V-0042');
    const search = await app.inject({ method: 'GET', url: '/api/products?q=milk', headers: { cookie: villager } });
    expect(search.json().reranked).toBe(true);
  });
});

describe('identifiant des événements', () => {
  it('prend le compte de la session plutôt que le user_id écrit par le navigateur', async () => {
    await consents({ personalization: true, analytics: true });
    // Page ouverte directement : le navigateur ne sait pas encore qui est connecté
    const res = await app.inject({
      method: 'POST',
      url: '/api/events',
      payload: { events: [event({ user_id: null, product_id: 'FS-0042' })] },
      headers: { cookie: villager },
    });
    expect(res.json().accepted).toBe(1);
    const row = db.prepare("SELECT user_id FROM events WHERE product_id = 'FS-0042' ORDER BY id DESC LIMIT 1").get() as { user_id: string };
    expect(row.user_id).toBe('V-0042');
  });
});
