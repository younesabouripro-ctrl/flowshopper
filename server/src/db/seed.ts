import { config } from '../config.js';
import type { OrderLine, Product, Villager } from '../types.js';
import { loadCatalog, loadOrders, loadVillagers } from './csv.js';
import type { DB } from './database.js';
import { countProducts } from './products.js';

export function seedProducts(db: DB, products: Product[]) {
  const insert = db.prepare(`
    INSERT OR REPLACE INTO products
    (id, name, brand, category, subcategory, description, size, unit, price_bells,
     unit_price_bells, unit_price_basis, labels, allergens, stock, nutrition, nutriscore)
    VALUES (@id, @name, @brand, @category, @subcategory, @description, @size, @unit, @priceBells,
     @unitPriceBells, @unitPriceBasis, @labels, @allergens, @stock, @nutrition, @nutriscore)
  `);
  db.transaction((items: Product[]) => {
    for (const p of items) {
      insert.run({
        ...p,
        labels: JSON.stringify(p.labels),
        allergens: p.allergens === null ? null : JSON.stringify(p.allergens),
        nutrition: JSON.stringify(p.nutrition),
      });
    }
  })(products);
}

export function seedVillagers(db: DB, villagers: Villager[]) {
  const insert = db.prepare(`
    INSERT OR REPLACE INTO villagers (id, declared_diets, declared_allergens, favorite_categories)
    VALUES (@id, @diets, @allergens, @favorites)
  `);
  db.transaction((items: Villager[]) => {
    for (const v of items) {
      insert.run({
        id: v.id,
        diets: JSON.stringify(v.declaredDiets),
        allergens: JSON.stringify(v.declaredAllergens),
        favorites: JSON.stringify(v.favoriteCategories),
      });
    }
  })(villagers);
}

/**
 * Crée le compte de chaque villageois de l'historique, avec le même identifiant et sans PIN :
 * le villageois choisit son PIN à sa première connexion. Sans effet sur les comptes existants.
 */
export function ensureVillagerAccounts(db: DB, now = new Date()) {
  const ids = db.prepare('SELECT id FROM villagers').all() as { id: string }[];
  const insert = db.prepare("INSERT OR IGNORE INTO accounts (id, role, created_at) VALUES (?, 'villager', ?)");
  db.transaction(() => {
    for (const { id } of ids) insert.run(id, now.toISOString());
  })();
  return ids.length;
}

/** Range l'historique : une ligne par commande dans `orders`, une ligne par produit dans `order_lines`. */
export function seedOrders(db: DB, lines: OrderLine[]) {
  const insertOrder = db.prepare(
    "INSERT OR IGNORE INTO orders (id, villager_id, order_number, ordered_at, source) VALUES (?, ?, ?, ?, 'history')",
  );
  const insertLine = db.prepare('INSERT OR REPLACE INTO order_lines (order_id, product_id, quantity) VALUES (?, ?, ?)');
  db.transaction(() => {
    for (const l of lines) {
      insertOrder.run(l.orderId, l.villagerId, l.orderNumber, l.orderDate);
      insertLine.run(l.orderId, l.productId, l.quantity);
    }
  })();
  return (db.prepare("SELECT COUNT(*) AS n FROM orders WHERE source = 'history'").get() as { n: number }).n;
}

/** Importe l'historique s'il ne l'est pas encore (y compris dans une base créée avant ce lot). */
export function ensureOrdersImported(db: DB, path = config.ordersCsv) {
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM orders WHERE source = 'history'").get() as { n: number };
  if (n > 0) return null;
  return seedOrders(db, loadOrders(path));
}

/** `withOrders: false` évite d'importer les 421 220 lignes d'historique dans les tests qui n'en ont pas besoin. */
export function seed(db: DB, { withOrders = true } = {}) {
  const products = loadCatalog(config.catalogCsv);
  const villagers = loadVillagers(config.usersCsv);
  seedProducts(db, products);
  seedVillagers(db, villagers);
  ensureVillagerAccounts(db);
  const orders = withOrders ? (ensureOrdersImported(db) ?? 0) : 0;
  return { products: products.length, villagers: villagers.length, orders };
}

/** Importe les CSV uniquement si la base est vide (premier lancement). */
export function seedIfEmpty(db: DB) {
  if (countProducts(db) > 0) return null;
  return seed(db);
}
