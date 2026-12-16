import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed } from '../src/db/seed.js';
import { createAuthService } from '../src/services/auth.js';
import { createEventForwarder } from '../src/services/forwarder.js';
import type { RecoClient } from '../src/services/reco.js';
import { createRandom, PROFILES } from '../src/simulator/profiles.js';
import { simulate } from '../src/simulator/run.js';

const KEY = 'cle-de-test-du-simulateur';
let db: DB;
let app: ReturnType<typeof buildApp>;
let site = '';
const recoCalls: { feature: string; user?: string }[] = [];

const stub: RecoClient = {
  enabled: true,
  async recommend(feature, params) {
    recoCalls.push({ feature, user: params.user_id });
    return { ok: true, items: ['FS-0001', 'FS-0004', 'FS-0005', 'FS-0006'].map((id) => ({ product_id: id, name: '', score: 0.5, reason: 'Test.' })) };
  },
  async rerank(_u, ids) {
    return ids;
  },
};

const count = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  app = buildApp(db, { auth: createAuthService(db), reco: stub, simulatorKey: KEY });
  await app.listen({ port: 0, host: '127.0.0.1' });
  site = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app.close();
});

describe('route du simulateur', () => {
  it('demande la clé, et n’existe pas sans SIMULATOR_KEY', async () => {
    const body = { villagerId: 'V-0042', personalization: true, analytics: true };
    expect((await app.inject({ method: 'POST', url: '/api/simulator/session', payload: body })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/simulator/session', payload: body, headers: { 'x-simulator-key': 'mauvaise' } })).statusCode).toBe(403);
    const ok = await app.inject({ method: 'POST', url: '/api/simulator/session', payload: body, headers: { 'x-simulator-key': KEY } });
    expect(ok.json().token).toBeTruthy();
    expect((await app.inject({ method: 'POST', url: '/api/simulator/session', payload: { ...body, villagerId: 'V-9999' }, headers: { 'x-simulator-key': KEY } })).statusCode).toBe(404);

    const closed = buildApp(openDb(':memory:'), {});
    expect((await closed.inject({ method: 'POST', url: '/api/simulator/session', payload: body, headers: { 'x-simulator-key': KEY } })).statusCode).toBe(404);
    await closed.close();
  });
});

describe('simulation', () => {
  it('explique une clé refusée, et tire un autre villageois si le premier a été effacé', async () => {
    const results = await simulate({ sessions: 6, concurrency: 1, delayMs: 0, seed: 3, site, key: 'mauvaise-cle', log: () => {} });
    const refused = results.filter((r) => r.errors.length > 0);
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.every((r) => r.errors[0] === 'clé du simulateur refusée (SIMULATOR_KEY différent du site)' && r.events === 0)).toBe(true);

    // V-0042 effacé : le simulateur en tire un autre au lieu d'échouer
    db.prepare("DELETE FROM sessions WHERE account_id = 'V-0042'").run();
    db.prepare("DELETE FROM accounts WHERE id = 'V-0042'").run();
    const after = await simulate({ sessions: 8, concurrency: 2, delayMs: 0, seed: 11, site, key: KEY, log: () => {} });
    expect(after.flatMap((r) => r.errors)).toEqual([]);
    expect(after.some((r) => r.villager === 'V-0042')).toBe(false);
    db.prepare('DELETE FROM events').run();
  });

  it('fait vivre la boutique avec des sessions marquées simulées, sans toucher aux vrais villageois', async () => {
    const lines: string[] = [];
    const results = await simulate({ sessions: 24, concurrency: 3, delayMs: 0, seed: 7, site, key: KEY, log: (l) => lines.push(l) });

    expect(results).toHaveLength(24);
    expect(lines).toHaveLength(24);
    expect(results.flatMap((r) => r.errors)).toEqual([]);
    expect(new Set(results.map((r) => r.profile)).size).toBeGreaterThanOrEqual(3);

    // Tout ce qui est enregistré est marqué simulé, et rien n'est refusé (le simulateur respecte le contrat et les consentements)
    const total = results.reduce((s, r) => s + r.events, 0);
    expect(total).toBeGreaterThan(50);
    expect(results.reduce((s, r) => s + r.rejected, 0)).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM events')).toBe(total);
    expect(count('SELECT COUNT(*) AS n FROM events WHERE simulated = 0')).toBe(0);
    // Les événements des sessions connectées portent l'identifiant du villageois joué
    const signedIn = results.find((r) => r.villager && r.consent.personalization && r.events > 0)!;
    expect(count('SELECT COUNT(*) AS n FROM events WHERE user_id = ?', signedIn.villager)).toBeGreaterThan(0);

    // Une session qui refuse tout n'envoie rien, et ses suggestions ne sont pas personnalisées
    for (const r of results.filter((x) => !x.consent.personalization && !x.consent.analytics)) expect(r.events).toBe(0);
    const refusing = results.find((r) => r.villager && !r.consent.personalization);
    if (refusing) expect(recoCalls.some((c) => c.user === refusing.villager)).toBe(false);

    // Les vrais villageois ne sont pas touchés : ni code, ni panier, ni consentement
    expect(count('SELECT COUNT(*) AS n FROM accounts WHERE pin_hash IS NOT NULL')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM cart_items')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM consents')).toBe(0);
  });

  it('envoie les événements simulés au service, marqués comme tels', async () => {
    const sent: { simulated?: boolean; user_id: string | null }[] = [];
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      const events = JSON.parse(String(init.body)).events as typeof sent;
      sent.push(...events);
      return new Response(JSON.stringify({ accepted: events.length, rejected: [] }), { status: 202 });
    }) as unknown as typeof fetch;
    const forwarder = createEventForwarder(db, { baseUrl: 'http://reco', fetchImpl: fakeFetch });
    while ((await forwarder.flushOnce()).status === 'sent') {
      /* lots suivants */
    }
    expect(sent.length).toBe(count("SELECT COUNT(*) AS n FROM events WHERE type != 'feature_used'"));
    expect(sent.every((e) => e.simulated === true)).toBe(true);
    expect(sent.some((e) => e.user_id?.startsWith('V-'))).toBe(true);
  });

  it('rejoue le même trafic avec la même graine', () => {
    const a = createRandom(42);
    const b = createRandom(42);
    const seq = (r: ReturnType<typeof createRandom>) => Array.from({ length: 20 }, () => `${r.weighted(PROFILES).name}:${r.villager()}`);
    expect(seq(a)).toEqual(seq(b));
    expect(seq(createRandom(43))).not.toEqual(seq(createRandom(42)));
  });
});
