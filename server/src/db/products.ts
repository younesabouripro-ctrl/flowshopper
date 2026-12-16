import type { Product } from '../types.js';
import type { DB } from './database.js';

export const countProducts = (db: DB) =>
  (db.prepare('SELECT COUNT(*) AS n FROM products').get() as { n: number }).n;

interface ProductRow {
  id: string;
  name: string;
  brand: string;
  category: string;
  subcategory: string;
  description: string;
  size: number;
  unit: string;
  price_bells: number;
  unit_price_bells: number;
  unit_price_basis: string;
  labels: string;
  allergens: string | null;
  stock: number;
  nutrition: string;
  nutriscore: string | null;
}

export const rowToProduct = (r: ProductRow): Product => ({
  id: r.id,
  name: r.name,
  brand: r.brand,
  category: r.category,
  subcategory: r.subcategory,
  description: r.description,
  size: r.size,
  unit: r.unit,
  priceBells: r.price_bells,
  unitPriceBells: r.unit_price_bells,
  unitPriceBasis: r.unit_price_basis,
  labels: JSON.parse(r.labels),
  allergens: r.allergens === null ? null : JSON.parse(r.allergens),
  stock: r.stock,
  nutrition: JSON.parse(r.nutrition),
  nutriscore: r.nutriscore,
});

export interface ProductQuery {
  q?: string;
  category?: string;
  subcategory?: string;
  limit: number;
  offset: number;
}

export function searchProducts(db: DB, query: ProductQuery) {
  const where: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.q) {
    where.push('(name LIKE @q OR brand LIKE @q OR subcategory LIKE @q)');
    params.q = `%${query.q}%`;
  }
  if (query.category) {
    where.push('category = @category');
    params.category = query.category;
  }
  if (query.subcategory) {
    where.push('subcategory = @subcategory');
    params.subcategory = query.subcategory;
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM products ${clause}`).get(params) as { n: number }).n;
  const rows = db
    .prepare(`SELECT * FROM products ${clause} ORDER BY category, subcategory, name LIMIT @limit OFFSET @offset`)
    .all({ ...params, limit: query.limit, offset: query.offset }) as ProductRow[];
  return { total, items: rows.map(rowToProduct) };
}

/** Identifiants de tous les résultats d'une recherche, dans l'ordre habituel (pour les faire réordonner). */
export function searchProductIds(db: DB, query: Omit<ProductQuery, 'limit' | 'offset'>, max = 500): string[] {
  const where: string[] = [];
  const params: Record<string, unknown> = {};
  if (query.q) {
    where.push('(name LIKE @q OR brand LIKE @q OR subcategory LIKE @q)');
    params.q = `%${query.q}%`;
  }
  if (query.category) {
    where.push('category = @category');
    params.category = query.category;
  }
  if (query.subcategory) {
    where.push('subcategory = @subcategory');
    params.subcategory = query.subcategory;
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return (
    db.prepare(`SELECT id FROM products ${clause} ORDER BY category, subcategory, name LIMIT @max`).all({ ...params, max }) as {
      id: string;
    }[]
  ).map((r) => r.id);
}

export function getProduct(db: DB, id: string): Product | null {
  const row = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as ProductRow | undefined;
  return row ? rowToProduct(row) : null;
}

export function listCategories(db: DB) {
  const rows = db
    .prepare('SELECT category, subcategory, COUNT(*) AS n FROM products GROUP BY category, subcategory ORDER BY category, subcategory')
    .all() as { category: string; subcategory: string; n: number }[];
  const map = new Map<string, { name: string; count: number; subcategories: { name: string; count: number }[] }>();
  for (const r of rows) {
    const entry = map.get(r.category) ?? { name: r.category, count: 0, subcategories: [] };
    entry.count += r.n;
    entry.subcategories.push({ name: r.subcategory, count: r.n });
    map.set(r.category, entry);
  }
  return [...map.values()];
}
