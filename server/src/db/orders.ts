import type { Product } from '../types.js';
import type { DB } from './database.js';
import { getProduct } from './products.js';

export interface OrderSummary {
  id: string;
  number: number;
  date: string;
  /** Nombre de produits différents. */
  lineCount: number;
  /** Nombre d'articles (somme des quantités). */
  itemCount: number;
  /** Total au prix actuel du catalogue : l'historique fourni ne contient pas les prix payés. */
  totalBells: number;
}

export interface OrderDetail extends OrderSummary {
  lines: { product: Product; quantity: number; lineTotalBells: number }[];
}

const SUMMARY = `
  SELECT o.id, o.order_number AS number, o.ordered_at AS date,
         COUNT(l.product_id) AS lineCount, SUM(l.quantity) AS itemCount,
         SUM(l.quantity * p.price_bells) AS totalBells
  FROM orders o
  JOIN order_lines l ON l.order_id = o.id
  JOIN products p ON p.id = l.product_id`;

/** Commandes d'un villageois, la plus récente en premier. */
export function listOrders(db: DB, villagerId: string, limit: number, offset: number) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM orders WHERE villager_id = ?').get(villagerId) as { n: number };
  const items = db
    .prepare(`${SUMMARY} WHERE o.villager_id = ? GROUP BY o.id ORDER BY o.ordered_at DESC, o.order_number DESC LIMIT ? OFFSET ?`)
    .all(villagerId, limit, offset) as OrderSummary[];
  return { total: n, items };
}

/** Détail d'une commande, seulement si elle appartient à ce villageois. */
export function getOrder(db: DB, villagerId: string, orderId: string): OrderDetail | null {
  const summary = db.prepare(`${SUMMARY} WHERE o.id = ? AND o.villager_id = ? GROUP BY o.id`).get(orderId, villagerId) as
    | OrderSummary
    | undefined;
  if (!summary) return null;
  const rows = db
    .prepare('SELECT product_id AS productId, quantity FROM order_lines WHERE order_id = ? ORDER BY product_id')
    .all(orderId) as { productId: string; quantity: number }[];
  const lines = rows.flatMap(({ productId, quantity }) => {
    const product = getProduct(db, productId);
    return product ? [{ product, quantity, lineTotalBells: product.priceBells * quantity }] : [];
  });
  return { ...summary, lines };
}
