import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed } from '../src/db/seed.js';
import { createAuthService } from '../src/services/auth.js';
import { validateEvent } from '../src/services/events.js';
import { createRecoClient, type RecoClient, type RecoFeature, type RecoParams, type RecoResult } from '../src/services/reco.js';

// ---------------------------------------------------------------- client HTTP face à un faux service

let fake: Server;
let baseUrl = '';
/** Réponse du faux service selon la feature demandée. */
const behaviour: Record<string, { status?: number; body?: unknown; delayMs?: number; raw?: string }> = {};
let lastUrl = '';

beforeAll(async () => {
  fake = createServer((req, res) => {
    lastUrl = req.url ?? '';
    if (lastUrl === '/search/rerank') {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const ids: string[] = JSON.parse(raw).product_ids;
        const b = behaviour.rerank ?? {};
        setTimeout(() => {
          res.writeHead(b.status ?? 200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(b.body ?? { product_ids: [...ids].reverse() }));
        }, b.delayMs ?? 0);
      });
      return;
    }
    const feature = lastUrl.split('?')[0].split('/').pop() ?? '';
    const b = behaviour[feature] ?? { status: 200, body: { items: [] } };
    setTimeout(() => {
      res.writeHead(b.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(b.raw ?? JSON.stringify(b.body));
    }, b.delayMs ?? 0);
  });
  await new Promise<void>((resolve) => fake.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => fake.close(() => resolve())));

describe('client du service de recommandation', () => {
  const client = () => createRecoClient({ baseUrl, timeoutMs: 300 });

  it('envoie la feature, k et les paramètres, et rend les produits dans l’ordre', async () => {
    behaviour.buy_again = {
      body: { feature: 'buy_again', items: [{ product_id: 'FS-0001', name: 'Baguette', score: 0.9, reason: 'Présent dans 8 de vos 10 commandes.' }] },
    };
    const r = await client().recommend('buy_again', { user_id: 'V-0042', k: 5 });
    expect(lastUrl).toBe('/recommendations/buy_again?k=5&user_id=V-0042');
    expect(r).toEqual({ ok: true, items: [{ product_id: 'FS-0001', name: 'Baguette', score: 0.9, reason: 'Présent dans 8 de vos 10 commandes.' }] });
  });

  it('coupe une raison trop longue à 120 caractères et ignore les éléments mal formés', async () => {
    behaviour.popular = { body: { items: [{ product_id: 'FS-0001', reason: 'x'.repeat(200) }, { name: 'sans id' }] } };
    const r = await client().recommend('popular', { k: 3 });
    expect(r.ok && r.items).toHaveLength(1);
    expect(r.ok && r.items[0].reason).toHaveLength(120);
  });

  it('rend le code d’erreur du contrat (no_history, warming_up…)', async () => {
    behaviour.usual = { status: 404, body: { error: { code: 'no_history', message: 'Aucun historique.' } } };
    behaviour.cold_start = { status: 503, body: { error: { code: 'warming_up', message: '…' } } };
    expect(await client().recommend('usual', { user_id: 'V-1001', k: 3 })).toEqual({ ok: false, code: 'no_history' });
    expect(await client().recommend('cold_start', { user_id: 'V-1001', k: 3 })).toEqual({ ok: false, code: 'warming_up' });
  });

  it('abandonne au-delà du délai, sans exception', async () => {
    behaviour.similar = { delayMs: 600, body: { items: [] } };
    const start = Date.now();
    expect(await client().recommend('similar', { product_id: 'FS-0001', k: 3 })).toEqual({ ok: false, code: 'timeout' });
    expect(Date.now() - start).toBeLessThan(550);
  });

  it('résiste à une réponse invalide, à un service arrêté et à un service désactivé', async () => {
    behaviour.picked_for_you = { raw: '<html>oups</html>' };
    expect(await client().recommend('picked_for_you', { user_id: 'V-0042', k: 3 })).toEqual({ ok: false, code: 'bad_response' });
    const stopped = createRecoClient({ baseUrl: 'http://127.0.0.1:9', timeoutMs: 300 });
    expect(await stopped.recommend('popular', { k: 3 })).toEqual({ ok: false, code: 'unavailable' });
    const disabled = createRecoClient({ baseUrl: '', timeoutMs: 300 });
    expect(disabled.enabled).toBe(false);
    expect(await disabled.recommend('popular', { k: 3 })).toEqual({ ok: false, code: 'unavailable' });
  });
});

describe('recherche réordonnée par le service', () => {
  const client = () => createRecoClient({ baseUrl, timeoutMs: 300 });

  it('rend le nouvel ordre des mêmes produits', async () => {
    delete behaviour.rerank;
    expect(await client().rerank('V-0042', ['FS-0001', 'FS-0002', 'FS-0003'])).toEqual(['FS-0003', 'FS-0002', 'FS-0001']);
  });

  it('ignore une réponse qui ajoute, retire ou double des produits, et un service trop lent', async () => {
    behaviour.rerank = { body: { product_ids: ['FS-0001', 'FS-9999'] } };
    expect(await client().rerank('V-0042', ['FS-0001', 'FS-0002'])).toBeNull();
    behaviour.rerank = { body: { product_ids: ['FS-0001', 'FS-0001'] } };
    expect(await client().rerank('V-0042', ['FS-0001', 'FS-0002'])).toBeNull();
    behaviour.rerank = { delayMs: 600 };
    expect(await client().rerank('V-0042', ['FS-0001', 'FS-0002'])).toBeNull();
    delete behaviour.rerank;
  });
});

// ---------------------------------------------------------------- route /api/recommendations

let db: DB;
let app: ReturnType<typeof buildApp>;
let villager = '';
let staff = '';
let outOfStock = '';
const calls: { feature: RecoFeature; params: RecoParams }[] = [];
const answers: Partial<Record<RecoFeature, RecoResult>> = {};

let rerankAnswer: ((ids: string[]) => string[] | null) | null = null;
const rerankCalls: { userId: string; ids: string[] }[] = [];
const stub: RecoClient = {
  enabled: true,
  async recommend(feature, params) {
    calls.push({ feature, params });
    return answers[feature] ?? { ok: true, items: [] };
  },
  async rerank(userId, ids) {
    rerankCalls.push({ userId, ids });
    return rerankAnswer ? rerankAnswer(ids) : null;
  },
};

const item = (product_id: string, reason = 'Parce que.') => ({ product_id, name: '', score: 0.5, reason });
const get = (url: string, cookie = '') => app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });

async function signIn(id: string, pin: string) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { id, pin } });
  return `fs_session=${res.cookies.find((x) => x.name === 'fs_session')!.value}`;
}

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  const auth = createAuthService(db);
  auth.ensureStaffAccounts([{ id: 'S-0001', pin: '4826' }]);
  app = buildApp(db, { auth, reco: stub });
  await app.ready();
  await app.inject({ method: 'POST', url: '/api/auth/choose-pin', payload: { id: 'V-0042', pin: '2580', pinConfirm: '2580' } });
  villager = await signIn('V-0042', '2580');
  // Le villageois accepte la personnalisation et les statistiques (bandeau RGPD).
  await app.inject({ method: 'PUT', url: '/api/me/consents', payload: { personalization: true, analytics: true }, headers: { cookie: villager } });
  staff = await signIn('S-0001', '4826');
  outOfStock = (db.prepare('SELECT id FROM products WHERE stock = 0 LIMIT 1').get() as { id: string }).id;
});

afterAll(async () => {
  await app.close();
  db.close();
});

describe('route des recommandations', () => {
  it('complète chaque produit avec notre catalogue et retire les ruptures et les inconnus', async () => {
    answers.popular = { ok: true, items: [item('FS-0001', 'Acheté par 412 villageois.'), item(outOfStock), item('FS-9999')] };
    const body = (await get('/api/recommendations/popular?k=3')).json();
    expect(body.feature).toBe('popular');
    expect(body.items).toHaveLength(1);
    expect(body.items[0].reason).toBe('Acheté par 412 villageois.');
    expect(body.items[0].product).toMatchObject({ id: 'FS-0001', priceBells: expect.any(Number), stock: expect.any(Number) });
  });

  it('prend l’identifiant dans la session, jamais dans l’adresse, et borne k entre 1 et 20', async () => {
    calls.length = 0;
    await get('/api/recommendations/buy_again?k=500&user_id=V-0001', villager);
    expect(calls[0]).toEqual({ feature: 'buy_again', params: expect.objectContaining({ user_id: 'V-0042', k: 20 }) });
  });

  it('ne demande rien de personnel pour un visiteur ni pour l’équipe de Nook', async () => {
    calls.length = 0;
    expect((await get('/api/recommendations/buy_again')).json().items).toEqual([]);
    expect((await get('/api/recommendations/picked_for_you', staff)).json().items).toEqual([]);
    expect(calls).toHaveLength(0);
    await get('/api/recommendations/popular', staff);
    expect(calls[0].params.user_id).toBeUndefined();
  });

  it('passe à « Pour bien commencer » quand le villageois n’a pas d’historique', async () => {
    answers.picked_for_you = { ok: false, code: 'no_history' };
    answers.cold_start = { ok: true, items: [item('FS-0002', 'Dans votre rayon préféré.')] };
    const body = (await get('/api/recommendations/picked_for_you', villager)).json();
    expect(body).toMatchObject({ feature: 'cold_start', fallback: true });
    expect(body.items[0].product.id).toBe('FS-0002');
  });

  it('montre « Populaire sur l’île » à un nouveau villageois quand cold_start ne répond pas', async () => {
    answers.buy_again = { ok: false, code: 'no_history' };
    answers.cold_start = { ok: false, code: 'internal_error' };
    answers.popular = { ok: true, items: [item('FS-0003', 'Très demandé sur l’île.')] };
    calls.length = 0;
    const body = (await get('/api/recommendations/buy_again', villager)).json();
    expect(body).toMatchObject({ feature: 'popular', fallback: true });
    expect(body.items[0].product.id).toBe('FS-0003');
    // Le villageois est envoyé avec popular : le service filtre ses allergies déclarées
    expect(calls.at(-1)).toMatchObject({ feature: 'popular', params: expect.objectContaining({ user_id: 'V-0042' }) });

    answers.cold_start = { ok: true, items: [] };
    expect((await get('/api/recommendations/buy_again', villager)).json().feature).toBe('popular');
  });

  it('répond 200 avec une liste vide quand le service est lent, en panne ou en démarrage', async () => {
    for (const code of ['timeout', 'unavailable', 'warming_up', 'internal_error']) {
      answers.popular = { ok: false, code };
      const res = await get('/api/recommendations/popular');
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ feature: 'popular', fallback: false, items: [], unavailable: code });
    }
  });

  it('demande « similar » avec le produit, et refuse une feature inconnue', async () => {
    calls.length = 0;
    expect((await get('/api/recommendations/similar')).json()).toMatchObject({ items: [], unavailable: 'missing_product' });
    await get('/api/recommendations/similar?productId=FS-0001&k=4', villager);
    expect(calls[0].params).toEqual(expect.objectContaining({ product_id: 'FS-0001', mode: 'similar', user_id: 'V-0042', k: 4 }));
    expect((await get('/api/recommendations/everything')).statusCode).toBe(400);
  });
});

describe('« Remplacer par… » et recherche réordonnée', () => {
  it('demande « similar » en mode replace pour un produit en rupture', async () => {
    calls.length = 0;
    await get('/api/recommendations/similar?productId=FS-0001&mode=replace');
    expect(calls[0].params.mode).toBe('replace');
  });

  it('réordonne la recherche d’un villageois, et seulement la sienne', async () => {
    rerankCalls.length = 0;
    rerankAnswer = (ids) => [...ids].reverse();
    const usual = (await get('/api/products?q=milk&limit=3')).json();
    expect(usual.reranked).toBe(false);
    expect(rerankCalls).toHaveLength(0); // visiteur : ordre habituel, sans appel au service
    const mine = (await get('/api/products?q=milk&limit=3', villager)).json();
    expect(mine.reranked).toBe(true);
    expect(mine.total).toBe(usual.total);
    expect(rerankCalls[0]).toMatchObject({ userId: 'V-0042' });
    // Ordre du service (ici inversé), mais les ruptures passent après les produits en stock.
    const stockOf = (id: string) => (db.prepare('SELECT stock FROM products WHERE id = ?').get(id) as { stock: number }).stock;
    const reversed = [...rerankCalls[0].ids].reverse();
    const expected = [...reversed.filter((id) => stockOf(id) > 0), ...reversed.filter((id) => stockOf(id) <= 0)].slice(0, 3);
    expect(mine.items.map((p: { id: string }) => p.id)).toEqual(expected);
    const all = (await get('/api/products?q=milk&limit=100', villager)).json().items as { stock: number }[];
    const firstOut = all.findIndex((p) => p.stock <= 0);
    if (firstOut >= 0) expect(all.slice(firstOut).every((p) => p.stock <= 0)).toBe(true);
    expect((await get('/api/products?q=milk', staff)).json().reranked).toBe(false);
  });

  it('garde l’ordre habituel quand le service ne répond pas à temps', async () => {
    rerankAnswer = () => null;
    const res = (await get('/api/products?q=milk&limit=3', villager)).json();
    expect(res.reranked).toBe(false);
    expect(res.items).toHaveLength(3);
  });
});

describe('événements des recommandations', () => {
  const base = { session_id: 's1', occurred_at: '2026-12-01T10:00:00Z', user_id: 'V-0042' };

  it('accepte les trois événements du contrat', () => {
    expect(validateEvent({ ...base, type: 'recommendation_shown', feature: 'buy_again', product_ids: ['FS-0001', 'FS-0002'] }).ok).toBe(true);
    expect(validateEvent({ ...base, type: 'recommendation_clicked', feature: 'popular', product_id: 'FS-0001', position: 1 }).ok).toBe(true);
    expect(validateEvent({ ...base, type: 'recommendation_dismissed', feature: 'similar', product_id: 'FS-0001', position: 3 }).ok).toBe(true);
  });

  it('refuse une feature inconnue, une liste vide ou une position invalide', () => {
    expect(validateEvent({ ...base, type: 'recommendation_shown', feature: 'top', product_ids: ['FS-0001'] })).toMatchObject({ ok: false });
    expect(validateEvent({ ...base, type: 'recommendation_shown', feature: 'popular', product_ids: [] })).toMatchObject({ ok: false });
    expect(validateEvent({ ...base, type: 'recommendation_clicked', feature: 'popular', product_id: 'FS-0001', position: 0 })).toMatchObject({ ok: false });
  });
});
