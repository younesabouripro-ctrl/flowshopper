// Vérifie que le mock respecte CONTRACT.md : formes de réponse, erreurs, garanties.
// Lancement : npm run test:mock (ou node --test mocks/reco-api/server.test.mjs)

import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CONTRACT_VERSION, FEATURES, createMockServer, loadData, parseCsv, readConfig } from './server.mjs';

let base;
let server;
let data;

before(async () => {
  data = loadData(readConfig({}));
  ({ server } = createMockServer(data, {}));
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => call('POST', '/__mock/reset'));

async function call(method, path, body, headers = { 'Content-Type': 'application/json' }) {
  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined, headers: res.headers };
}

const reco = (feature, query = '') => call('GET', `/recommendations/${feature}?${query}`);

function assertError(res, status, code) {
  assert.equal(res.status, status);
  assert.equal(res.body.error.code, code);
  assert.equal(typeof res.body.error.message, 'string');
  assert.ok(res.body.error.message.length > 0);
}

function assertItems(body, feature, k) {
  assert.equal(body.feature, feature);
  assert.ok('user_id' in body);
  assert.ok(Array.isArray(body.items));
  assert.ok(body.items.length <= k);
  let previous = Infinity;
  for (const item of body.items) {
    assert.deepEqual(Object.keys(item).sort(), ['name', 'product_id', 'reason', 'score']);
    assert.ok(data.byId.has(item.product_id), `${item.product_id} absent du catalogue`);
    assert.ok(item.score >= 0 && item.score <= 1);
    assert.equal(Math.round(item.score * 1000) / 1000, item.score, 'score à 3 décimales');
    assert.ok(item.score <= previous, 'items triés du plus au moins recommandé');
    previous = item.score;
    assert.ok(item.reason.length > 0 && item.reason.length <= 120, `raison trop longue : ${item.reason}`);
  }
}

const QUERIES = {
  popular: 'k=5',
  usual: 'user_id=V-0001&k=5',
  buy_again: 'user_id=V-0001&k=5',
  similar: 'product_id=FS-0001&k=5',
  picked_for_you: 'user_id=V-0001&k=5',
  cold_start: 'user_id=V-1001&k=5',
};

describe('outils', () => {
  test('parseCsv gère les guillemets, les virgules et les guillemets doublés', () => {
    const rows = parseCsv('a,b\n"x, y","il dit ""oui"""\r\n1,2\n');
    assert.deepEqual(rows, [{ a: 'x, y', b: 'il dit "oui"' }, { a: '1', b: '2' }]);
  });
});

describe('santé', () => {
  test('GET /health répond ok et annonce la version du contrat', async () => {
    const res = await call('GET', '/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok' });
    assert.equal(res.headers.get('x-contract-version'), CONTRACT_VERSION);
  });
});

describe('§5 recommandations : forme commune', () => {
  for (const feature of FEATURES) {
    test(`${feature} renvoie au plus k produits avec score et raison`, async () => {
      const res = await reco(feature, QUERIES[feature]);
      assert.equal(res.status, 200);
      assertItems(res.body, feature, 5);
      assert.ok(res.body.items.length > 0);
    });
  }

  test('k par défaut vaut 5, et k=1 renvoie un seul produit', async () => {
    assert.equal((await reco('popular')).body.items.length, 5);
    assert.equal((await reco('popular', 'k=1')).body.items.length, 1);
  });

  test('usual explique par la fréquence de commande', async () => {
    const res = await reco('usual', 'user_id=V-0001');
    assert.match(res.body.items[0].reason, /^Dans \d+ de vos \d+ commandes\.$/);
  });

  test('popular filtre par rayon', async () => {
    const res = await reco('popular', 'category=Bakery&k=10');
    assert.ok(res.body.items.every((i) => data.byId.get(i.product_id).subcategory === 'Bakery'));
  });

  test('picked_for_you ne propose que des produits jamais achetés', async () => {
    const bought = data.history.get('V-0001').products;
    const res = await reco('picked_for_you', 'user_id=V-0001&k=10');
    assert.ok(res.body.items.every((i) => !bought.has(i.product_id)));
  });

  test('similar exclut le produit lui-même et ses autres formats', async () => {
    const res = await reco('similar', 'product_id=FS-0001&k=20');
    const names = res.body.items.map((i) => i.name.toLowerCase());
    assert.ok(res.body.items.every((i) => i.product_id !== 'FS-0001'));
    assert.ok(names.every((n) => !n.startsWith('coral bay gourmet baguette')));
  });

  test('similar en mode replace l\'annonce dans la raison', async () => {
    const res = await reco('similar', 'product_id=FS-0001&mode=replace');
    assert.ok(res.body.items.every((i) => i.reason.startsWith('Pour remplacer ce produit')));
  });

  test('cold_start privilégie les rayons préférés déclarés', async () => {
    await call('PUT', '/villagers/V-1001/preferences', { favorite_categories: ['Pet'] });
    const res = await reco('cold_start', 'user_id=V-1001&k=3');
    assert.ok(res.body.items.every((i) => data.byId.get(i.product_id).subcategory === 'Pet'));
  });
});

describe('§5 garanties', () => {
  test('aucun allergène déclaré, et jamais d\'allergènes non renseignés', async () => {
    const declared = ['gluten', 'milk'];
    await call('PUT', '/villagers/V-0001/preferences', { declared_allergens: declared });
    for (const feature of FEATURES) {
      // Toutes les features reçoivent le villageois, y compris popular et similar où il est facultatif
      const query = `${QUERIES[feature].replace('user_id=V-1001&', '').replace('user_id=V-0001&', '')}&user_id=V-0001`;
      const res = await reco(feature, query.replace('k=5', 'k=20'));
      assert.equal(res.status, 200, feature);
      for (const item of res.body.items) {
        const allergens = data.byId.get(item.product_id).allergens;
        assert.notEqual(allergens, null, `${feature} : ${item.product_id} a des allergènes non renseignés`);
        assert.ok(!allergens.some((a) => declared.includes(a)), `${feature} : ${item.product_id} contient un allergène déclaré`);
      }
    }
  });

  test('le régime vegan déclaré est respecté pour les rayons alimentaires', async () => {
    await call('PUT', '/villagers/V-0001/preferences', { declared_diets: ['vegan'] });
    const res = await reco('picked_for_you', 'user_id=V-0001&k=20');
    for (const item of res.body.items) {
      const p = data.byId.get(item.product_id);
      if (['Food', 'Beverages', 'Baby'].includes(p.category)) assert.ok(p.labels.includes('vegan'), p.id);
    }
  });

  test('un produit passé à 0 en stock n\'est plus recommandé', async () => {
    const top = (await reco('popular', 'k=1')).body.items[0].product_id;
    assert.equal((await call('PUT', `/stock/${top}`, { stock: 0 })).status, 204);
    const after = await reco('popular', 'k=20');
    assert.ok(after.body.items.every((i) => i.product_id !== top));
  });

  test('les produits en rupture dans le catalogue ne sont jamais proposés', async () => {
    const res = await reco('popular', 'k=20');
    assert.ok(res.body.items.every((i) => data.byId.get(i.product_id).stock > 0));
  });
});

describe('§5 erreurs', () => {
  for (const feature of ['usual', 'buy_again', 'picked_for_you']) {
    test(`${feature} : no_history pour un nouveau villageois`, async () => {
      assertError(await reco(feature, 'user_id=V-1001'), 404, 'no_history');
    });
  }
  test('unknown_product', async () => assertError(await reco('similar', 'product_id=FS-9999'), 404, 'unknown_product'));
  test('k hors de 1–20', async () => {
    assertError(await reco('popular', 'k=0'), 400, 'invalid_parameter');
    assertError(await reco('popular', 'k=21'), 400, 'invalid_parameter');
    assertError(await reco('popular', 'k=abc'), 400, 'invalid_parameter');
  });
  test('user_id manquant', async () => assertError(await reco('usual'), 400, 'invalid_parameter'));
  test('product_id manquant', async () => assertError(await reco('similar'), 400, 'invalid_parameter'));
  test('mode invalide', async () => assertError(await reco('similar', 'product_id=FS-0001&mode=x'), 400, 'invalid_parameter'));
  test('feature inconnue', async () => assertError(await reco('trending'), 400, 'invalid_parameter'));
  test('JSON invalide', async () => assertError(await call('POST', '/events', '{oups'), 400, 'invalid_parameter'));
  test('route inconnue', async () => assertError(await call('GET', '/nope'), 404, 'unknown_route'));
});

describe('§5 recherche réordonnée', () => {
  const ids = ['FS-0500', 'FS-0001', 'FS-0002'];

  test('sans user_id, l\'ordre reçu est renvoyé tel quel', async () => {
    const res = await call('POST', '/search/rerank', { product_ids: ids });
    assert.deepEqual(res.body, { product_ids: ids });
  });

  test('avec user_id, les mêmes identifiants, les plus achetés d\'abord', async () => {
    const h = data.history.get('V-0001').products;
    const favourite = [...h].sort((a, b) => b[1].length - a[1].length)[0][0];
    const input = [...ids, favourite];
    const res = await call('POST', '/search/rerank', { user_id: 'V-0001', product_ids: input });
    assert.equal(res.status, 200);
    assert.deepEqual([...res.body.product_ids].sort(), [...input].sort());
    assert.equal(res.body.product_ids[0], favourite);
  });

  test('product_ids invalide', async () => {
    assertError(await call('POST', '/search/rerank', { product_ids: 'FS-0001' }), 400, 'invalid_parameter');
  });
});

describe('§4 événements', () => {
  const valid = {
    type: 'recommendation_clicked', session_id: 's1', occurred_at: '2026-11-30T10:15:00Z',
    user_id: 'V-0042', feature: 'buy_again', product_id: 'FS-0001', position: 2, simulated: false,
  };

  test('accepte les valides et liste les rejets avec leur raison', async () => {
    const res = await call('POST', '/events', {
      events: [
        valid,
        { ...valid, type: 'teleported' },
        { ...valid, occurred_at: 'hier' },
        { type: 'order_placed', session_id: 's1', occurred_at: '2026-11-30T10:20:00Z', order_id: 'O-1', lines: [{ product_id: 'FS-0001', quantity: 2 }] },
        { type: 'cart_item_added', session_id: 's1', occurred_at: '2026-11-30T10:20:00Z', product_id: 'FS-0001', quantity: 1, source: 'ailleurs' },
      ],
    });
    assert.equal(res.status, 202);
    assert.equal(res.body.accepted, 2);
    assert.deepEqual(res.body.rejected.map((r) => r.index), [1, 2, 4]);
    assert.ok(res.body.rejected.every((r) => r.reason.length > 0));
    assert.equal((await call('GET', '/__mock/events')).body.accepted.length, 2);
  });

  test('accepte le text/plain envoyé par sendBeacon', async () => {
    const res = await call('POST', '/events', JSON.stringify({ events: [valid] }), { 'Content-Type': 'text/plain' });
    assert.equal(res.status, 202);
    assert.equal(res.body.accepted, 1);
  });

  test('refuse un lot de plus de 100 événements', async () => {
    assertError(await call('POST', '/events', { events: Array(101).fill(valid) }), 400, 'invalid_parameter');
  });
});

describe('§6 données des villageois', () => {
  test('préférences : régime inconnu refusé', async () => {
    assertError(await call('PUT', '/villagers/V-0001/preferences', { declared_diets: ['paleo'] }), 400, 'invalid_parameter');
  });

  test('stock : produit inconnu et valeur invalide', async () => {
    assertError(await call('PUT', '/stock/FS-9999', { stock: 0 }), 404, 'unknown_product');
    assertError(await call('PUT', '/stock/FS-0001', { stock: -1 }), 400, 'invalid_parameter');
  });

  test('effacement : événements et historique oubliés', async () => {
    await call('POST', '/events', {
      events: [{ type: 'product_viewed', session_id: 's', occurred_at: '2026-11-30T10:00:00Z', user_id: 'V-0001', product_id: 'FS-0001' }],
    });
    assert.equal((await call('DELETE', '/villagers/V-0001')).status, 204);
    assert.equal((await call('GET', '/__mock/events')).body.accepted.length, 0);
    assertError(await reco('usual', 'user_id=V-0001'), 404, 'no_history');
    assert.equal((await reco('cold_start', 'user_id=V-0001')).status, 200);
  });
});

describe('scénarios de panne (la boutique doit marcher sans le service)', () => {
  const scenario = (name, extra = {}) => call('POST', '/__mock/scenario', { scenario: name, ...extra });

  test('warming_up : 503 sur /health et sur les recommandations', async () => {
    await scenario('warming_up');
    const health = await call('GET', '/health');
    assert.equal(health.status, 503);
    assert.deepEqual(health.body, { status: 'warming_up' });
    assertError(await reco('popular'), 503, 'warming_up');
  });

  test('internal_error : 500', async () => {
    await scenario('internal_error');
    assertError(await reco('popular'), 500, 'internal_error');
  });

  test('slow : répond après le délai du site (800 ms)', async () => {
    await scenario('slow', { slow_ms: 900 });
    const start = Date.now();
    const res = await reco('popular');
    assert.equal(res.status, 200);
    assert.ok(Date.now() - start >= 850);
  });

  test('empty : liste vide, ce n\'est pas une erreur', async () => {
    await scenario('empty');
    const res = await reco('usual', 'user_id=V-0001');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items, []);
  });

  test('scénario inconnu refusé', async () => assertError(await scenario('apocalypse'), 400, 'invalid_parameter'));
});
