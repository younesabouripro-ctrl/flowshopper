import Database from 'better-sqlite3';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DB, openDb } from '../src/db/database.js';
import { createConsentService } from '../src/services/consents.js';
import { eventStats, storeBatch } from '../src/services/events.js';
import { createEventForwarder, toServiceEvent } from '../src/services/forwarder.js';

const event = (over: Record<string, unknown> = {}) => ({
  type: 'product_viewed',
  session_id: 's1',
  occurred_at: '2026-12-01T10:00:00Z',
  user_id: 'V-0042',
  product_id: 'FS-0001',
  ...over,
});

type Answer = { status: number; body?: unknown } | 'timeout' | 'down';

let db: DB;
let sentBatches: Record<string, unknown>[][];
let answer: Answer;

/** Faux service : garde chaque lot reçu et répond selon `answer`. */
const fakeFetch = (async (_url: string, init: RequestInit) => {
  if (answer === 'down') throw new TypeError('fetch failed');
  if (answer === 'timeout') throw Object.assign(new Error('délai dépassé'), { name: 'TimeoutError' });
  sentBatches.push(JSON.parse(String(init.body)).events);
  return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status });
}) as unknown as typeof fetch;

const forwarder = () => createEventForwarder(db, { baseUrl: 'http://reco', fetchImpl: fakeFetch });

beforeEach(() => {
  db = openDb(':memory:');
  db.prepare("INSERT INTO accounts (id, role, created_at) VALUES ('V-0042', 'villager', '2026-12-01')").run();
  createConsentService(db).set('V-0042', { personalization: true, analytics: true });
  sentBatches = [];
  answer = { status: 202, body: { accepted: 0, rejected: [] } };
});

describe('envoi des événements au service de recommandation', () => {
  it('envoie les événements en attente, dans l’ordre, puis les marque comme envoyés', async () => {
    storeBatch(db, { events: [event(), event({ product_id: 'FS-0002' })] });
    expect(await forwarder().flushOnce()).toEqual({ status: 'sent', sent: 2, rejected: 0 });
    expect(sentBatches[0].map((e) => e.product_id)).toEqual(['FS-0001', 'FS-0002']);
    expect(await forwarder().flushOnce()).toEqual({ status: 'idle' }); // rien n'est renvoyé
    expect(eventStats(db).forwarding).toMatchObject({ sent: 2, pending: 0, rejectedByService: 0 });
  });

  it('garde les événements quand le service est en panne, lent ou en démarrage, et les envoie ensuite', async () => {
    storeBatch(db, { events: [event()] });
    for (const a of ['down', 'timeout', { status: 503, body: { error: { code: 'warming_up' } } }] as Answer[]) {
      answer = a;
      expect((await forwarder().flushOnce()).status).toBe('failed');
    }
    expect(eventStats(db).forwarding.pending).toBe(1);
    answer = { status: 202, body: { accepted: 1, rejected: [] } };
    expect(await forwarder().flushOnce()).toEqual({ status: 'sent', sent: 1, rejected: 0 });
  });

  it('note la raison d’un événement rejeté par le service et ne le renvoie pas', async () => {
    storeBatch(db, { events: [event(), event({ type: 'cart_item_added', quantity: 1, source: 'cart' })] });
    answer = { status: 202, body: { accepted: 1, rejected: [{ index: 1, reason: 'Champ source manquant ou invalide.' }] } };
    expect(await forwarder().flushOnce()).toEqual({ status: 'sent', sent: 1, rejected: 1 });
    const stats = eventStats(db).forwarding;
    expect(stats).toMatchObject({ sent: 1, pending: 0, rejectedByService: 1 });
    expect(stats.lastRejections).toEqual([{ type: 'cart_item_added', reason: 'Champ source manquant ou invalide.' }]);
  });

  it('marque un lot refusé en entier (400) au lieu de le renvoyer sans fin', async () => {
    storeBatch(db, { events: [event()] });
    answer = { status: 400, body: { error: { code: 'invalid_parameter', message: 'JSON invalide.' } } };
    expect(await forwarder().flushOnce()).toEqual({ status: 'sent', sent: 0, rejected: 1 });
    expect(eventStats(db).forwarding.lastRejections[0]).toMatchObject({ reason: 'lot refusé : JSON invalide.' });
  });

  it('envoie 100 événements au plus par lot', async () => {
    for (let i = 0; i < 3; i++) storeBatch(db, { events: Array.from({ length: 50 }, () => event()) });
    await forwarder().flushOnce();
    await forwarder().flushOnce();
    expect(sentBatches.map((b) => b.length)).toEqual([100, 50]);
  });

  it('ne fait rien quand le service est désactivé', async () => {
    storeBatch(db, { events: [event()] });
    const off = createEventForwarder(db, { baseUrl: '', fetchImpl: fakeFetch });
    expect(off.enabled).toBe(false);
    expect(await off.flushOnce()).toEqual({ status: 'idle' });
    expect(sentBatches).toHaveLength(0);
  });
});

describe('envoi automatique', () => {
  afterEach(() => vi.useRealTimers());

  it('envoie toutes les 5 s, et espace les essais quand le service est en panne', async () => {
    vi.useFakeTimers();
    const logs: string[] = [];
    const f = createEventForwarder(db, { baseUrl: 'http://reco', fetchImpl: fakeFetch, log: (m) => logs.push(m) });
    storeBatch(db, { events: [event()] });
    answer = 'down';
    f.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(logs).toEqual(['Événements non envoyés au service (unavailable), nouvel essai dans 10 s']);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(logs[1]).toContain('nouvel essai dans 20 s');
    answer = { status: 202, body: { accepted: 1, rejected: [] } };
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sentBatches).toHaveLength(1);
    expect(eventStats(db).forwarding.pending).toBe(0);
    f.stop();
    storeBatch(db, { events: [event()] });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sentBatches).toHaveLength(1); // arrêté : plus rien ne part
  });
});

describe('préparation d’un événement pour le service', () => {
  it('ne transmet jamais un identifiant de l’équipe de Nook, ni un champ hors contrat', () => {
    expect(toServiceEvent(event({ user_id: 'S-0001' })).user_id).toBeNull();
    expect(toServiceEvent(event({ user_id: 'V-1001' })).user_id).toBe('V-1001');
    expect(toServiceEvent(event({ password: 'x', __invalid_json: true }))).not.toHaveProperty('password');
  });
});

describe('base déjà existante', () => {
  it('ajoute les colonnes d’envoi à une base créée avant cette version', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'fs-')), 'old.db');
    const old = new Database(path);
    old.exec(`CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, received_at TEXT NOT NULL, occurred_at TEXT NOT NULL,
      type TEXT NOT NULL, session_id TEXT NOT NULL, user_id TEXT, product_id TEXT, payload TEXT NOT NULL, simulated INTEGER NOT NULL DEFAULT 0)`);
    old.close();
    const migrated = openDb(path);
    const columns = (migrated.prepare('PRAGMA table_info(events)').all() as { name: string }[]).map((c) => c.name);
    expect(columns).toEqual(expect.arrayContaining(['forwarded_at', 'forward_error']));
    migrated.close();
  });
});
