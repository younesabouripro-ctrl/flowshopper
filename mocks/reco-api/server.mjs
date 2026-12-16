// Mock du service de recommandation (équipe AI) pour l'équipe Web.
//
// Il respecte CONTRACT.md (sections 4, 5 et 6) : mêmes routes, mêmes formats de
// réponse, mêmes codes d'erreur et mêmes garanties (allergènes, régimes, ruptures).
// Les recommandations viennent de règles simples sur les vrais CSV (popularité,
// fréquence d'achat, même rayon) : elles sont plausibles, pas « intelligentes ».
//
// Aucune dépendance : `node mocks/reco-api/server.mjs` (Node 20 ou plus récent).

import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CONTRACT_VERSION = '0.1.0';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const FEATURES = ['popular', 'usual', 'buy_again', 'similar', 'picked_for_you', 'cold_start'];
export const SCENARIOS = ['normal', 'slow', 'warming_up', 'internal_error', 'empty'];
export const EVENT_TYPES = {
  product_viewed: { product_id: 'string' },
  search_performed: { query: 'string', result_count: 'integer' },
  cart_item_added: { product_id: 'string', quantity: 'integer', source: 'source' },
  cart_item_removed: { product_id: 'string', quantity: 'integer' },
  order_placed: { order_id: 'string', lines: 'lines' },
  recommendation_shown: { feature: 'feature', product_ids: 'string[]' },
  recommendation_clicked: { feature: 'feature', product_id: 'string', position: 'integer' },
  recommendation_dismissed: { feature: 'feature', product_id: 'string', position: 'integer' },
};
const CART_SOURCES = ['catalog', 'product_page', 'recommendation', 'usual_basket'];
const DIETS = ['vegan', 'vegetarian', 'gluten_free'];
const DIET_LABELS = { vegan: ['vegan'], vegetarian: ['vegetarian', 'vegan'], gluten_free: ['gluten_free'] };
const EDIBLE_CATEGORIES = new Set(['Food', 'Beverages', 'Baby']);
const MAX_BATCH = 100;
const MAX_REASON = 120;

// ---------------------------------------------------------------- configuration

/** Lit le .env de la racine sans écraser les variables déjà définies. */
function loadDotEnv() {
  const file = resolve(ROOT_DIR, '.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
}

export function readConfig(env = process.env) {
  const fromRoot = (p) => resolve(ROOT_DIR, p);
  return {
    port: Number(env.RECO_MOCK_PORT ?? 8000),
    catalogCsv: fromRoot(env.CATALOG_CSV ?? './data/flowshopper_catalog.csv'),
    usersCsv: fromRoot(env.USERS_CSV ?? './data/flowshopper_users.csv'),
    ordersCsv: fromRoot(env.ORDERS_CSV ?? './data/flowshopper_orders.csv'),
    scenario: env.RECO_MOCK_SCENARIO ?? 'normal',
    slowMs: Number(env.RECO_MOCK_SLOW_MS ?? 1500),
    warmupMs: Number(env.RECO_MOCK_WARMUP_MS ?? 0),
  };
}

// ---------------------------------------------------------------- données

/** Analyse un CSV avec champs entre guillemets (les descriptions contiennent des virgules). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows.filter((r) => r.length > 1 || r[0] !== '');
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

const splitList = (value) => (value ? value.split('|').filter(Boolean) : []);

export function loadData(config) {
  const products = parseCsv(readFileSync(config.catalogCsv, 'utf8')).map((p) => ({
    id: p.id,
    name: p.name,
    category: p.category,
    subcategory: p.subcategory,
    unitPrice: Number(p.unit_price_bells),
    unitPriceBasis: p.unit_price_basis,
    labels: splitList(p.labels),
    // Champ vide = allergènes non renseignés, jamais « aucun allergène » (D-07)
    allergens: p.allergens ? splitList(p.allergens) : null,
    stock: Number(p.stock),
    nutriscore: p.nutriscore,
  }));

  const villagers = new Map(
    parseCsv(readFileSync(config.usersCsv, 'utf8')).map((u) => [
      u.user_id,
      {
        declared_diets: splitList(u.declared_diets),
        declared_allergens: splitList(u.declared_allergens),
        favorite_categories: splitList(u.favorite_categories),
      },
    ]),
  );

  // Historique : le fichier n'a pas de guillemets, une découpe simple suffit (421 220 lignes).
  const history = new Map(); // user_id -> { orders: Map(order_id -> date), products: Map(product_id -> dates[]) }
  const lines = readFileSync(config.ordersCsv, 'utf8').split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const [orderId, userId, , date, productId] = lines[i].split(',');
    let h = history.get(userId);
    if (!h) history.set(userId, (h = { orders: new Map(), products: new Map() }));
    h.orders.set(orderId, date);
    const dates = h.products.get(productId);
    if (dates) dates.push(date);
    else h.products.set(productId, [date]);
  }

  // Popularité : nombre de villageois différents qui ont acheté le produit
  const buyers = new Map();
  for (const h of history.values()) for (const id of h.products.keys()) buyers.set(id, (buyers.get(id) ?? 0) + 1);

  return { products, byId: new Map(products.map((p) => [p.id, p])), villagers, history, buyers };
}

// ---------------------------------------------------------------- règles métier

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const truncate = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
const reason = (text) => truncate(text, MAX_REASON);
const quoteName = (name) => `« ${truncate(name, 45)} »`;

/** Même produit dans un autre format : « Baguette 1 piece » et « Baguette 2 pieces ». */
const baseName = (name) => name.replace(/\s+(pack of \d+|\d+([.,]\d+)?\s*[a-zA-Z]+)$/i, '').toLowerCase();

const NUTRI_ORDER = 'ABCDE';

export function createMock(data, options = {}) {
  const state = {
    scenario: options.scenario ?? 'normal',
    slowMs: options.slowMs ?? 1500,
    readyAt: Date.now() + (options.warmupMs ?? 0),
    stock: new Map(), // surcharges reçues par PUT /stock
    preferences: new Map(), // surcharges reçues par PUT /villagers/{id}/preferences
    events: [], // événements acceptés (inspection : GET /__mock/events)
    rejected: [],
    erased: new Set(), // villageois effacés par DELETE /villagers/{id}
  };

  const stockOf = (p) => state.stock.get(p.id) ?? p.stock;
  const preferencesOf = (userId) =>
    state.preferences.get(userId) ??
    data.villagers.get(userId) ?? { declared_diets: [], declared_allergens: [], favorite_categories: [] };

  /** Garanties du contrat §5 : stock, allergènes (inconnu = pas sûr), régimes. */
  function isAllowed(product, prefs) {
    if (stockOf(product) <= 0) return false;
    const allergens = prefs?.declared_allergens ?? [];
    if (allergens.length) {
      if (product.allergens === null) return false;
      if (product.allergens.some((a) => allergens.includes(a))) return false;
    }
    const diets = prefs?.declared_diets ?? [];
    if (diets.length && EDIBLE_CATEGORIES.has(product.category)) {
      if (diets.some((d) => !(DIET_LABELS[d] ?? [d]).some((l) => product.labels.includes(l)))) return false;
    }
    return true;
  }

  function requireHistory(userId) {
    const h = data.history.get(userId);
    if (!h || state.erased.has(userId)) throw new ApiError(404, 'no_history', `Aucun historique d'achat pour ${userId}.`);
    return h;
  }

  /** Classe des candidats [{ product, raw, reason }] : filtre, garde k, normalise le score entre 0 et 1. */
  function finish(candidates, prefs, k) {
    const kept = [];
    for (const c of candidates.sort((a, b) => b.raw - a.raw)) {
      if (kept.length === k) break;
      if (isAllowed(c.product, prefs)) kept.push(c);
    }
    const max = kept[0]?.raw || 1;
    return kept.map((c) => ({
      product_id: c.product.id,
      name: c.product.name,
      score: Math.round((Math.max(0, c.raw) / max) * 1000) / 1000,
      reason: reason(c.reason),
    }));
  }

  const popularCandidates = (filter = () => true, why) =>
    data.products
      .filter(filter)
      .map((product) => {
        const n = data.buyers.get(product.id) ?? 0;
        return { product, raw: n, reason: why(n) };
      })
      .filter((c) => c.raw > 0);

  const features = {
    popular({ userId, k, category }) {
      const prefs = userId ? preferencesOf(userId) : null;
      const filter = category ? (p) => p.category === category || p.subcategory === category : undefined;
      const why = (n) => `Acheté par ${n} villageois de l'île${category ? ' dans ce rayon' : ''}.`;
      return finish(popularCandidates(filter, why), prefs, k);
    },

    usual({ userId, k }) {
      const h = requireHistory(userId);
      const total = h.orders.size;
      // Fréquence d'achat ; à égalité, le plus récemment acheté passe devant
      const lastDate = (dates) => dates.reduce((m, d) => (d > m ? d : m), '');
      const recency = (dates) => Date.parse(lastDate(dates)) / 1e13; // < 1 : ne départage que les égalités
      const candidates = [...h.products].map(([id, dates]) => ({
        product: data.byId.get(id),
        raw: dates.length + recency(dates),
        reason: `Dans ${dates.length} de vos ${total} commandes.`,
      }));
      return finish(candidates.filter((c) => c.product), preferencesOf(userId), k);
    },

    buy_again({ userId, k }) {
      const h = requireHistory(userId);
      const total = h.orders.size;
      const lastOrders = new Set([...h.orders.values()].sort().slice(-3));
      const candidates = [];
      for (const [id, dates] of h.products) {
        const product = data.byId.get(id);
        const share = dates.length / total;
        if (!product || share < 0.3) continue; // en dessous, mieux vaut se taire
        const sorted = [...new Set(dates)].sort();
        const days = (a, b) => (new Date(b) - new Date(a)) / 86_400_000;
        const interval = sorted.length > 1 ? Math.round(days(sorted[0], sorted.at(-1)) / (sorted.length - 1)) : 0;
        const recent = sorted.some((d) => lastOrders.has(d));
        candidates.push({
          product,
          raw: share * (recent ? 1 : 0.7),
          reason: interval > 0
            ? `Vous l'achetez environ tous les ${interval} jours.`
            : `Dans ${dates.length} de vos ${total} commandes.`,
        });
      }
      return finish(candidates, preferencesOf(userId), k);
    },

    picked_for_you({ userId, k }) {
      const h = requireHistory(userId);
      // Produit le plus acheté par rayon, pour expliquer la suggestion par ce que le villageois connaît
      const anchors = new Map();
      for (const [id, dates] of h.products) {
        const p = data.byId.get(id);
        if (!p) continue;
        const current = anchors.get(p.subcategory);
        if (!current || dates.length > current.count) anchors.set(p.subcategory, { product: p, count: dates.length });
      }
      const candidates = data.products
        .filter((p) => !h.products.has(p.id) && anchors.has(p.subcategory))
        .map((product) => ({
          product,
          raw: (data.buyers.get(product.id) ?? 0) * Math.log1p(anchors.get(product.subcategory).count),
          reason: `Les villageois qui achètent ${quoteName(anchors.get(product.subcategory).product.name)} achètent aussi ce produit.`,
        }));
      return finish(candidates, preferencesOf(userId), k);
    },

    similar({ userId, k, productId, mode }) {
      const source = data.byId.get(productId);
      if (!source) throw new ApiError(404, 'unknown_product', `Le produit ${productId} n'existe pas dans le catalogue.`);
      const base = baseName(source.name);
      const candidates = data.products
        .filter((p) => p.id !== source.id && p.subcategory === source.subcategory && baseName(p.name) !== base)
        .map((product) => {
          const parts = ['même rayon'];
          let raw = 1;
          if (product.unitPriceBasis === source.unitPriceBasis && source.unitPrice > 0) {
            const ratio = product.unitPrice / source.unitPrice;
            raw += 1 - Math.min(1, Math.abs(1 - ratio));
            if (ratio < 0.95) parts.push('moins cher');
            else if (ratio > 1.05) parts.push('plus cher');
            else parts.push('prix proche');
          }
          if (product.nutriscore) {
            parts.push(`Nutri-Score ${product.nutriscore}`);
            raw += (NUTRI_ORDER.length - NUTRI_ORDER.indexOf(product.nutriscore)) / 10;
          }
          const text = parts.join(', ');
          return {
            product,
            raw,
            reason: mode === 'replace' ? `Pour remplacer ce produit : ${text}.` : `${text[0].toUpperCase()}${text.slice(1)}.`,
          };
        });
      return finish(candidates, userId ? preferencesOf(userId) : null, k);
    },

    cold_start({ userId, k }) {
      const prefs = preferencesOf(userId);
      const favorites = prefs.favorite_categories;
      const inFavorites = (p) => favorites.includes(p.subcategory) || favorites.includes(p.category);
      // Rayons préférés déclarés d'abord (par popularité), puis popularité de l'île en repli
      const FAVORITE_BONUS = 1e6;
      const candidates = popularCandidates(undefined, () => '').map((c) =>
        favorites.length && inFavorites(c.product)
          ? { ...c, raw: c.raw + FAVORITE_BONUS, reason: `Très apprécié dans un rayon que vous aimez (${c.product.subcategory}).` }
          : { ...c, reason: `Un des produits préférés de l'île : acheté par ${c.raw} villageois.` },
      );
      return finish(candidates, prefs, k);
    },
  };

  function rerank(userId, productIds) {
    const h = userId ? data.history.get(userId) : undefined;
    if (!h) return productIds;
    const count = (id) => h.products.get(id)?.length ?? 0;
    // Tri stable : à égalité, l'ordre reçu est conservé
    return productIds.map((id, i) => ({ id, i, n: count(id) })).sort((a, b) => b.n - a.n || a.i - b.i).map((x) => x.id);
  }

  function validateEvent(event) {
    if (!event || typeof event !== 'object' || Array.isArray(event)) return "L'événement n'est pas un objet.";
    const spec = EVENT_TYPES[event.type];
    if (!spec) return `Type d'événement inconnu : ${JSON.stringify(event.type)}.`;
    if (typeof event.session_id !== 'string' || !event.session_id) return 'session_id manquant.';
    if (typeof event.occurred_at !== 'string' || Number.isNaN(Date.parse(event.occurred_at)))
      return 'occurred_at doit être une date ISO 8601.';
    if (event.user_id != null && typeof event.user_id !== 'string') return 'user_id doit être un texte ou null.';
    if (event.simulated !== undefined && typeof event.simulated !== 'boolean') return 'simulated doit être un booléen.';
    for (const [field, kind] of Object.entries(spec)) {
      const v = event[field];
      const ok = {
        string: () => typeof v === 'string' && v !== '',
        integer: () => Number.isInteger(v) && v >= 0,
        source: () => CART_SOURCES.includes(v),
        feature: () => FEATURES.includes(v),
        'string[]': () => Array.isArray(v) && v.every((x) => typeof x === 'string'),
        lines: () =>
          Array.isArray(v) && v.length > 0 &&
          v.every((l) => l && typeof l.product_id === 'string' && Number.isInteger(l.quantity) && l.quantity > 0),
      }[kind]();
      if (!ok) return `Champ ${field} manquant ou invalide pour ${event.type}.`;
    }
    return null;
  }

  // ---------------------------------------------------------------- routes

  function parseK(raw) {
    if (raw === null) return 5;
    const k = Number(raw);
    if (!Number.isInteger(k) || k < 1 || k > 20) throw new ApiError(400, 'invalid_parameter', 'k doit être un entier entre 1 et 20.');
    return k;
  }

  function requireParam(value, name) {
    if (!value) throw new ApiError(400, 'invalid_parameter', `Le paramètre ${name} est obligatoire.`);
    return value;
  }

  function validatePreferences(body) {
    if (!body || typeof body !== 'object') throw new ApiError(400, 'invalid_parameter', 'Le corps doit être un objet JSON.');
    const lists = ['declared_diets', 'declared_allergens', 'favorite_categories'];
    for (const key of lists) {
      const v = body[key] ?? [];
      if (!Array.isArray(v) || !v.every((x) => typeof x === 'string'))
        throw new ApiError(400, 'invalid_parameter', `${key} doit être une liste de textes.`);
    }
    const unknownDiet = (body.declared_diets ?? []).find((d) => !DIETS.includes(d));
    if (unknownDiet) throw new ApiError(400, 'invalid_parameter', `Régime inconnu : ${unknownDiet}.`);
    return Object.fromEntries(lists.map((key) => [key, [...new Set(body[key] ?? [])]]));
  }

  /** Renvoie { status, body } ; body undefined = pas de contenu. */
  async function handle(method, url, body) {
    const path = url.pathname;
    const warming = Date.now() < state.readyAt || state.scenario === 'warming_up';

    // Routes de pilotage du mock (absentes du vrai service)
    if (path === '/__mock/scenario' && method === 'POST') {
      if (!SCENARIOS.includes(body?.scenario))
        throw new ApiError(400, 'invalid_parameter', `Scénario inconnu. Valeurs : ${SCENARIOS.join(', ')}.`);
      state.scenario = body.scenario;
      if (Number.isInteger(body.slow_ms)) state.slowMs = body.slow_ms;
      return { status: 200, body: { scenario: state.scenario, slow_ms: state.slowMs } };
    }
    if (path === '/__mock/events' && method === 'GET') return { status: 200, body: { accepted: state.events, rejected: state.rejected } };
    if (path === '/__mock/reset' && method === 'POST') {
      Object.assign(state, { scenario: 'normal', readyAt: 0, events: [], rejected: [] });
      state.stock.clear();
      state.preferences.clear();
      state.erased.clear();
      return { status: 204 };
    }

    if (path === '/health' && method === 'GET')
      return warming ? { status: 503, body: { status: 'warming_up' } } : { status: 200, body: { status: 'ok' } };

    // Scénarios d'échec, pour vérifier que la boutique marche sans le service
    if (state.scenario === 'internal_error') throw new ApiError(500, 'internal_error', 'Erreur simulée par le mock (scénario internal_error).');
    if (warming) throw new ApiError(503, 'warming_up', 'Les modèles sont en cours de préparation, réessayez dans quelques secondes.');
    if (state.scenario === 'slow') await new Promise((r) => setTimeout(r, state.slowMs));

    let match;
    if ((match = path.match(/^\/recommendations\/([a-z_]+)$/)) && method === 'GET') {
      const feature = match[1];
      if (!FEATURES.includes(feature))
        throw new ApiError(400, 'invalid_parameter', `Feature inconnue : ${feature}. Valeurs : ${FEATURES.join(', ')}.`);
      const q = url.searchParams;
      const params = { k: parseK(q.get('k')), userId: q.get('user_id') || null };
      if (['usual', 'buy_again', 'picked_for_you', 'cold_start'].includes(feature)) requireParam(params.userId, 'user_id');
      if (feature === 'similar') {
        params.productId = requireParam(q.get('product_id'), 'product_id');
        params.mode = q.get('mode') ?? 'similar';
        if (!['similar', 'replace'].includes(params.mode))
          throw new ApiError(400, 'invalid_parameter', 'mode doit valoir similar ou replace.');
      }
      if (feature === 'popular') params.category = q.get('category') || null;
      const items = state.scenario === 'empty' ? [] : features[feature](params);
      return { status: 200, body: { feature, user_id: params.userId, items } };
    }

    if (path === '/search/rerank' && method === 'POST') {
      const ids = body?.product_ids;
      if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string'))
        throw new ApiError(400, 'invalid_parameter', 'product_ids doit être une liste de textes.');
      return { status: 200, body: { product_ids: rerank(body.user_id ?? null, ids) } };
    }

    if (path === '/events' && method === 'POST') {
      const events = body?.events;
      if (!Array.isArray(events)) throw new ApiError(400, 'invalid_parameter', 'Le corps doit contenir une liste events.');
      if (events.length > MAX_BATCH) throw new ApiError(400, 'invalid_parameter', `Lot trop grand : ${MAX_BATCH} événements maximum.`);
      const rejected = [];
      events.forEach((event, index) => {
        const why = validateEvent(event);
        if (why) rejected.push({ index, reason: why });
        else state.events.push(event);
      });
      state.rejected.push(...rejected.map((r) => ({ ...r, event: events[r.index] })));
      return { status: 202, body: { accepted: events.length - rejected.length, rejected } };
    }

    if ((match = path.match(/^\/villagers\/([^/]+)\/preferences$/)) && method === 'PUT') {
      const userId = decodeURIComponent(match[1]);
      state.preferences.set(userId, validatePreferences(body));
      state.erased.delete(userId);
      return { status: 204 };
    }

    if ((match = path.match(/^\/villagers\/([^/]+)$/)) && method === 'DELETE') {
      const userId = decodeURIComponent(match[1]);
      state.preferences.delete(userId);
      state.events = state.events.filter((e) => e.user_id !== userId);
      state.rejected = state.rejected.filter((r) => r.event?.user_id !== userId);
      // Contrat §6 [À valider] : le mock « oublie » aussi l'historique fourni de ce villageois.
      state.erased.add(userId);
      state.preferences.set(userId, { declared_diets: [], declared_allergens: [], favorite_categories: [] });
      return { status: 204 };
    }

    if ((match = path.match(/^\/stock\/([^/]+)$/)) && method === 'PUT') {
      const productId = decodeURIComponent(match[1]);
      if (!data.byId.has(productId)) throw new ApiError(404, 'unknown_product', `Le produit ${productId} n'existe pas dans le catalogue.`);
      if (!Number.isInteger(body?.stock) || body.stock < 0)
        throw new ApiError(400, 'invalid_parameter', 'stock doit être un entier positif ou nul.');
      state.stock.set(productId, body.stock);
      return { status: 204 };
    }

    throw new ApiError(404, 'unknown_route', `Route inconnue : ${method} ${path}.`);
  }

  return { handle, state };
}

// ---------------------------------------------------------------- serveur HTTP

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return undefined;
  try {
    return JSON.parse(text); // accepte aussi le text/plain envoyé par sendBeacon
  } catch {
    throw new ApiError(400, 'invalid_parameter', "Le corps de la requête n'est pas du JSON valide.");
  }
}

export function createMockServer(data, options) {
  const mock = createMock(data, options);
  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('X-Contract-Version', CONTRACT_VERSION);
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    let result;
    try {
      const url = new URL(req.url, 'http://mock');
      const body = ['POST', 'PUT'].includes(req.method) ? await readBody(req) : undefined;
      result = await mock.handle(req.method, url, body);
    } catch (err) {
      const known = err instanceof ApiError;
      if (!known) console.error(err);
      result = {
        status: known ? err.status : 500,
        body: { error: { code: known ? err.code : 'internal_error', message: known ? err.message : 'Erreur imprévue du mock.' } },
      };
    }
    if (result.body === undefined) return res.writeHead(result.status).end();
    res.writeHead(result.status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(result.body));
  });
  return { server, mock };
}

// Lancement direct : node mocks/reco-api/server.mjs
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  loadDotEnv();
  const config = readConfig();
  if (!SCENARIOS.includes(config.scenario)) {
    console.error(`RECO_MOCK_SCENARIO inconnu : ${config.scenario}. Valeurs : ${SCENARIOS.join(', ')}.`);
    process.exit(1);
  }
  const started = Date.now();
  const data = loadData(config);
  const { server } = createMockServer(data, config);
  server.listen(config.port, () => {
    console.log(
      `Mock du service de recommandation (contrat ${CONTRACT_VERSION}) sur http://localhost:${config.port}` +
        ` — ${data.products.length} produits, ${data.history.size} villageois, chargé en ${Date.now() - started} ms,` +
        ` scénario « ${config.scenario} ».`,
    );
  });
}
