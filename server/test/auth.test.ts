import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed } from '../src/db/seed.js';
import { checkNewPin, createAuthService, hashPin, normalizeId, pinMatches } from '../src/services/auth.js';

let db: DB;
let clock = Date.parse('2026-11-25T10:00:00Z');
let app: ReturnType<typeof buildApp>;

const post = (url: string, payload: object, cookie?: string) =>
  app.inject({ method: 'POST', url, payload, headers: cookie ? { cookie } : {} });
const sessionCookie = (res: { cookies: { name: string; value: string }[] }) => {
  const c = res.cookies.find((x) => x.name === 'fs_session');
  return c ? `fs_session=${c.value}` : '';
};

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  const auth = createAuthService(db, { now: () => clock });
  auth.ensureStaffAccounts([{ id: 'S-0001', pin: '4826' }, { id: 'mauvais', pin: '1' }]);
  app = buildApp(db, { auth });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  db.close();
});

beforeEach(() => {
  clock += 3_600_000; // une heure plus tard à chaque test : pas de blocage hérité
});

describe('outils', () => {
  it('normalise les identifiants', () => {
    expect(normalizeId('v42')).toBe('V-0042');
    expect(normalizeId(' V-0042 ')).toBe('V-0042');
    expect(normalizeId('s1')).toBe('S-0001');
    expect(normalizeId('x-1')).toBeNull();
    expect(normalizeId(42)).toBeNull();
  });

  it('refuse les PIN mal formés, trop faciles ou différents de la confirmation', () => {
    expect(() => checkNewPin('12a4', undefined)).toThrow('4 chiffres');
    expect(() => checkNewPin('1111', undefined)).toThrow('trop facile');
    expect(() => checkNewPin('2580', '2581')).toThrow('identiques');
    expect(checkNewPin('2580', '2580')).toBe('2580');
  });

  it('ne stocke jamais le PIN en clair', () => {
    const stored = hashPin('2580');
    expect(stored).not.toContain('2580');
    expect(pinMatches('2580', stored)).toBe(true);
    expect(pinMatches('2581', stored)).toBe(false);
    expect(pinMatches('2580', 'abimé')).toBe(false);
  });
});

describe('connexion', () => {
  it('demande de choisir un PIN à la première connexion d’un villageois de l’historique', async () => {
    const res = await post('/api/auth/login', { id: 'v12', pin: '2580' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'pin_not_set', id: 'V-0012' });

    const chosen = await post('/api/auth/choose-pin', { id: 'V-0012', pin: '2580', pinConfirm: '2580' });
    expect(chosen.statusCode).toBe(200);
    expect(chosen.json().account).toEqual({ id: 'V-0012', role: 'villager' });
    expect(sessionCookie(chosen)).not.toBe('');

    const again = await post('/api/auth/choose-pin', { id: 'V-0012', pin: '9876', pinConfirm: '9876' });
    expect(again.json().error).toBe('pin_already_set');
  });

  it('connecte avec le bon PIN, refuse un identifiant inconnu ou mal formé', async () => {
    await post('/api/auth/choose-pin', { id: 'V-0013', pin: '2580', pinConfirm: '2580' });
    const ok = await post('/api/auth/login', { id: 'V-0013', pin: '2580' });
    expect(ok.statusCode).toBe(200);
    const cookie = sessionCookie(ok);
    const me = await app.inject({ url: '/api/auth/me', headers: { cookie } });
    expect(me.json().account).toEqual({ id: 'V-0013', role: 'villager' });

    expect((await post('/api/auth/login', { id: 'V-9999', pin: '2580' })).json().error).toBe('unknown_account');
    expect((await post('/api/auth/login', { id: 'bonjour', pin: '2580' })).json().error).toBe('invalid_id');
  });

  it('bloque le compte 15 minutes après 5 erreurs', async () => {
    await post('/api/auth/choose-pin', { id: 'V-0014', pin: '2580', pinConfirm: '2580' });
    for (let i = 1; i <= 4; i++) {
      const res = await post('/api/auth/login', { id: 'V-0014', pin: '0001' });
      expect(res.json()).toMatchObject({ error: 'invalid_pin', remainingAttempts: 5 - i });
    }
    const locked = await post('/api/auth/login', { id: 'V-0014', pin: '0001' });
    expect(locked.statusCode).toBe(429);
    // Même le bon PIN est refusé pendant le blocage…
    expect((await post('/api/auth/login', { id: 'V-0014', pin: '2580' })).json().error).toBe('locked');
    // … puis accepté après 15 minutes.
    clock += 15 * 60_000 + 1;
    expect((await post('/api/auth/login', { id: 'V-0014', pin: '2580' })).statusCode).toBe(200);
  });

  it('crée un nouveau villageois sans historique', async () => {
    const res = await post('/api/auth/signup', { pin: '2580', pinConfirm: '2580' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ account: { id: 'V-1001', role: 'villager' }, isNew: true });
    const prefs = db.prepare('SELECT declared_allergens FROM villagers WHERE id = ?').get('V-1001');
    expect(prefs).toEqual({ declared_allergens: '[]' });
    const second = await post('/api/auth/signup', { pin: '2580', pinConfirm: '2580' });
    expect(second.json().account.id).toBe('V-1002');
    expect((await post('/api/auth/signup', { pin: '1234', pinConfirm: '1234' })).json().error).toBe('weak_pin');
  });

  it('connecte l’équipe de Nook avec son rôle, et ignore une entrée mal formée du .env', async () => {
    const res = await post('/api/auth/login', { id: 'S-0001', pin: '4826' });
    expect(res.json().account).toEqual({ id: 'S-0001', role: 'staff', staffRole: 'manager' });
  });

  it('déconnecte et rejette une session expirée ou absente', async () => {
    await post('/api/auth/choose-pin', { id: 'V-0015', pin: '2580', pinConfirm: '2580' });
    const cookie = sessionCookie(await post('/api/auth/login', { id: 'V-0015', pin: '2580' }));
    await post('/api/auth/logout', {}, cookie);
    expect((await app.inject({ url: '/api/auth/me', headers: { cookie } })).statusCode).toBe(401);
    expect((await app.inject('/api/auth/me')).statusCode).toBe(401);

    const fresh = sessionCookie(await post('/api/auth/login', { id: 'V-0015', pin: '2580' }));
    clock += 31 * 86_400_000;
    expect((await app.inject({ url: '/api/auth/me', headers: { cookie: fresh } })).statusCode).toBe(401);
  });
});
