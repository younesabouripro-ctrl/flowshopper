import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { type DB, openDb } from '../src/db/database.js';
import { seed } from '../src/db/seed.js';
import { createConsentService } from '../src/services/consents.js';
import { productType } from '../src/services/budget.js';
import type { RecoClient } from '../src/services/reco.js';

let db: DB;
let app: ReturnType<typeof buildApp>;
let villager = '';
const recommend = vi.fn<RecoClient['recommend']>();
const reco: RecoClient = { enabled: true, recommend: (...a) => recommend(...a), rerank: async () => null };

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, cookie = villager) =>
  app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });

/** Deux produits du même type, de marques différentes (le plus cher, le moins cher). */
function pairOfType(type: string) {
  const rows = db.prepare('SELECT id, name, brand, price_bells FROM products ORDER BY price_bells DESC').all() as {
    id: string;
    name: string;
    brand: string;
    price_bells: number;
  }[];
  const same = rows.filter((r) => productType(r.name, r.brand) === type);
  return { dear: same[0], cheap: same[same.length - 1] };
}
const setStock = (id: string, stock: number) => db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(stock, id);
const setLabels = (id: string, labels: string[]) => db.prepare('UPDATE products SET labels = ? WHERE id = ?').run(JSON.stringify(labels), id);
const setAllergens = (id: string, a: string[] | null) =>
  db.prepare('UPDATE products SET allergens = ? WHERE id = ?').run(a === null ? null : JSON.stringify(a), id);

beforeAll(async () => {
  db = openDb(':memory:');
  seed(db, { withOrders: false });
  app = buildApp(db, { reco });
  await app.ready();
  await app.inject({ method: 'POST', url: '/api/auth/choose-pin', payload: { id: 'V-0042', pin: '2580', pinConfirm: '2580' } });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { id: 'V-0042', pin: '2580' } });
  villager = `fs_session=${res.cookies.find((c) => c.name === 'fs_session')!.value}`;
  createConsentService(db).set('V-0042', { personalization: true, analytics: true });
});

afterAll(async () => {
  await app.close();
  db.close();
});

beforeEach(async () => {
  recommend.mockReset();
  recommend.mockResolvedValue({ ok: false, code: 'unavailable' });
  await req('DELETE', '/api/cart');
  await req('PUT', '/api/me/preferences', { diets: [], allergens: [], favoriteCategories: [] });
});

describe('type de produit', () => {
  it('retire la marque et la taille', () => {
    expect(productType('Coral Bay Gourmet Baguette 1 piece', 'Coral Bay Gourmet')).toBe('baguette');
    expect(productType('Driftwood Farms Croissants pack of 4', 'Driftwood Farms')).toBe('croissants');
    expect(productType('Driftwood Farms Skimmed milk 1 L', 'Driftwood Farms')).toBe('skimmed milk');
  });
});

describe('budget', () => {
  it('se fixe, se lit et se retire ; valeurs absurdes refusées ; réservé aux villageois', async () => {
    expect((await req('GET', '/api/me/budget', undefined, '')).statusCode).toBe(401);
    expect((await req('PUT', '/api/me/budget', { budgetBells: 1500 })).json()).toEqual({ budgetBells: 1500 });
    expect((await req('GET', '/api/me/budget')).json()).toEqual({ budgetBells: 1500 });
    for (const bad of [10, 2.5, 'beaucoup', -3, 5_000_000]) {
      const res = await req('PUT', '/api/me/budget', { budgetBells: bad });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('invalid_budget');
    }
    expect((await req('PUT', '/api/me/budget', { budgetBells: null })).json()).toEqual({ budgetBells: null });
  });

  it('apparaît dans « Mes données »', async () => {
    await req('PUT', '/api/me/budget', { budgetBells: 900 });
    expect((await req('GET', '/api/me/data')).json().account.budgetBells).toBe(900);
  });
});

describe('propositions moins chères', () => {
  it('propose le même produit d’une autre marque, avec l’économie, et dit si le panier rentre dans le budget', async () => {
    const { dear, cheap } = pairOfType('baguette');
    setStock(dear.id, 10);
    setStock(cheap.id, 10);
    await req('POST', '/api/cart/items', { productId: dear.id, quantity: 2 });
    await req('PUT', '/api/me/budget', { budgetBells: dear.price_bells * 2 - 1 });

    const s = (await req('GET', '/api/cart/savings')).json();
    expect(s.remainingBells).toBe(-1);
    expect(s.suggestions[0]).toMatchObject({
      replaces: { product: { id: dear.id }, quantity: 2 },
      product: { id: cheap.id },
      quantity: 2,
      savingBells: (dear.price_bells - cheap.price_bells) * 2,
      reason: 'Même produit, autre marque.',
      source: 'catalog',
    });
    expect(s.fitsWithAll).toBe(true);
  });

  it('prend aussi les produits proposés par le service de recommandation, s’ils sont moins chers', async () => {
    const { dear, cheap } = pairOfType('baguette');
    const other = db.prepare('SELECT id, price_bells FROM products WHERE price_bells < ? AND stock > 5 AND id NOT IN (?, ?) LIMIT 1').get(
      cheap.price_bells,
      dear.id,
      cheap.id,
    ) as { id: string; price_bells: number };
    await req('POST', '/api/cart/items', { productId: dear.id, quantity: 1 });
    recommend.mockResolvedValue({ ok: true, items: [{ product_id: other.id, name: '', score: 1, reason: 'Souvent choisi à la place' }] });

    const s = (await req('GET', '/api/cart/savings')).json();
    expect(recommend).toHaveBeenCalledWith('similar', expect.objectContaining({ product_id: dear.id, mode: 'replace', user_id: 'V-0042' }));
    expect(s.suggestions[0]).toMatchObject({ product: { id: other.id }, reason: 'Souvent choisi à la place', source: 'recommendation' });
  });

  it('sans consentement à la personnalisation, le service ne reçoit pas l’identifiant', async () => {
    const consents = createConsentService(db);
    consents.set('V-0042', { personalization: false, analytics: false });
    const { dear } = pairOfType('baguette');
    await req('POST', '/api/cart/items', { productId: dear.id, quantity: 1 });
    await req('GET', '/api/cart/savings');
    expect(recommend.mock.calls[0][1].user_id).toBeUndefined();
    consents.set('V-0042', { personalization: true, analytics: true });
  });

  it('ne propose jamais un allergène déclaré, ni un produit aux allergènes non renseignés', async () => {
    const { dear, cheap } = pairOfType('baguette');
    await req('POST', '/api/cart/items', { productId: dear.id, quantity: 1 });
    await req('PUT', '/api/me/preferences', { diets: [], allergens: ['sesame'], favoriteCategories: [] });
    setAllergens(cheap.id, ['gluten', 'sesame']);
    expect((await req('GET', '/api/cart/savings')).json().suggestions.map((x: { product: { id: string } }) => x.product.id)).not.toContain(cheap.id);
    setAllergens(cheap.id, null);
    expect((await req('GET', '/api/cart/savings')).json().suggestions.map((x: { product: { id: string } }) => x.product.id)).not.toContain(cheap.id);
    setAllergens(cheap.id, ['gluten']);
    expect((await req('GET', '/api/cart/savings')).json().suggestions[0].product.id).toBe(cheap.id);
  });

  it('garde les régimes déclarés que respectait le produit d’origine, et le stock nécessaire', async () => {
    const { dear, cheap } = pairOfType('baguette');
    setLabels(dear.id, ['vegan']);
    setLabels(cheap.id, []);
    await req('POST', '/api/cart/items', { productId: dear.id, quantity: 3 });
    await req('PUT', '/api/me/preferences', { diets: ['vegan'], allergens: [], favoriteCategories: [] });
    expect((await req('GET', '/api/cart/savings')).json().suggestions).toEqual([]);

    setLabels(cheap.id, ['vegan']);
    setStock(cheap.id, 2); // pas assez pour 3
    expect((await req('GET', '/api/cart/savings')).json().suggestions).toEqual([]);
    setStock(cheap.id, 10);
    expect((await req('GET', '/api/cart/savings')).json().suggestions[0].product.id).toBe(cheap.id);
  });
});

describe('remplacer une ligne du panier', () => {
  it('remplace à la même quantité, en une seule fois', async () => {
    const { dear, cheap } = pairOfType('baguette');
    setStock(cheap.id, 10);
    await req('POST', '/api/cart/items', { productId: dear.id, quantity: 2 });
    const res = await req('POST', '/api/cart/replace', { from: dear.id, to: cheap.id });
    expect(res.statusCode).toBe(200);
    expect(res.json().quantity).toBe(2);
    expect(res.json().cart.lines.map((l: { product: { id: string }; quantity: number }) => [l.product.id, l.quantity])).toEqual([[cheap.id, 2]]);
  });

  it('stock insuffisant : refus clair, panier inchangé ; produit absent du panier : 404', async () => {
    const { dear, cheap } = pairOfType('baguette');
    await req('POST', '/api/cart/items', { productId: dear.id, quantity: 3 });
    setStock(cheap.id, 1);
    const res = await req('POST', '/api/cart/replace', { from: dear.id, to: cheap.id });
    expect(res.statusCode).toBe(409);
    expect((await req('GET', '/api/cart')).json().lines.map((l: { product: { id: string } }) => l.product.id)).toEqual([dear.id]);
    expect((await req('POST', '/api/cart/replace', { from: 'FS-9999', to: cheap.id })).statusCode).toBe(404);
    setStock(cheap.id, 10);
  });
});
