import type { DB } from '../db/database.js';
import { getProduct } from '../db/products.js';
import type { Product } from '../types.js';

export const MAX_QUANTITY = 99;

export interface CartLine {
  product: Product;
  quantity: number;
  lineTotalBells: number;
  /** Panier partagé : qui a ajouté la ligne (null = le propriétaire du panier). */
  addedBy: string | null;
}

export interface Cart {
  lines: CartLine[];
  /** Nombre d'articles (somme des quantités), affiché dans l'en-tête. */
  itemCount: number;
  totalBells: number;
}

/** Refus prévu, avec un code stable pour le site et un message lisible. */
export class CartError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/**
 * Panier gardé côté serveur : le villageois le retrouve sur un autre appareil, et il servira au paiement.
 * Règles : produit existant, en stock, quantité entière entre 1 et le stock disponible (99 au plus).
 */
/**
 * `ownerOf` : panier sur lequel agit un villageois (panier partagé : celui de son créateur). Par défaut, le sien.
 * Chaque fonction reçoit le villageois qui agit ; le panier lu ou modifié est celui de `ownerOf(villageois)`.
 */
export function createCartService(db: DB, now: () => Date = () => new Date(), ownerOf: (villagerId: string) => string = (id) => id) {
  function read(actorId: string): Cart {
    const accountId = ownerOf(actorId);
    const rows = db
      .prepare('SELECT product_id AS productId, quantity, added_by AS addedBy FROM cart_items WHERE account_id = ? ORDER BY added_at, product_id')
      .all(accountId) as { productId: string; quantity: number; addedBy: string | null }[];
    const lines = rows.flatMap(({ productId, quantity, addedBy }) => {
      const product = getProduct(db, productId);
      return product ? [{ product, quantity, lineTotalBells: product.priceBells * quantity, addedBy: addedBy === accountId ? null : addedBy }] : [];
    });
    return {
      lines,
      itemCount: lines.reduce((n, l) => n + l.quantity, 0),
      totalBells: lines.reduce((n, l) => n + l.lineTotalBells, 0),
    };
  }

  const currentQuantity = (actorId: string, productId: string) =>
    (
      db.prepare('SELECT quantity FROM cart_items WHERE account_id = ? AND product_id = ?').get(ownerOf(actorId), productId) as
        | { quantity: number }
        | undefined
    )?.quantity ?? 0;

  /** Fixe la quantité d'un produit (0 = retirer). Toutes les vérifications passent par ici. */
  function setQuantity(actorId: string, productId: unknown, rawQuantity: unknown): Cart {
    const accountId = ownerOf(actorId);
    if (typeof productId !== 'string' || !productId) {
      throw new CartError(400, 'invalid_product', 'Produit manquant.');
    }
    const quantity = Number(rawQuantity);
    if (!Number.isInteger(quantity) || quantity < 0) {
      throw new CartError(400, 'invalid_quantity', 'La quantité doit être un nombre entier positif.');
    }

    if (quantity === 0) {
      db.prepare('DELETE FROM cart_items WHERE account_id = ? AND product_id = ?').run(accountId, productId);
      return read(actorId);
    }

    const product = getProduct(db, productId);
    if (!product) throw new CartError(404, 'product_not_found', 'Ce produit n’existe pas.');
    if (product.stock <= 0) {
      throw new CartError(409, 'out_of_stock', `${product.name} est en rupture de stock.`, { available: 0 });
    }
    const max = Math.min(product.stock, MAX_QUANTITY);
    if (quantity > max) {
      throw new CartError(
        409,
        'not_enough_stock',
        product.stock < MAX_QUANTITY
          ? `Il ne reste que ${product.stock} exemplaire(s) de ce produit.`
          : `${MAX_QUANTITY} exemplaires au maximum par produit.`,
        { available: max },
      );
    }

    db.prepare(
      `INSERT INTO cart_items (account_id, product_id, quantity, added_at, added_by) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(account_id, product_id) DO UPDATE SET quantity = excluded.quantity`,
    ).run(accountId, productId, quantity, now().toISOString(), actorId);
    return read(actorId);
  }

  return {
    read,
    setQuantity,
    /** Ajoute `quantity` exemplaires à ce qui est déjà dans le panier. */
    add(accountId: string, productId: unknown, rawQuantity: unknown = 1): Cart {
      const quantity = Number(rawQuantity);
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new CartError(400, 'invalid_quantity', 'La quantité doit être un nombre entier positif.');
      }
      const id = typeof productId === 'string' ? productId : '';
      return setQuantity(accountId, productId, currentQuantity(accountId, id) + quantity);
    },
    /**
     * Ajoute plusieurs produits d'un coup (« Refaire mon panier habituel »). Un produit en rupture
     * ou au stock insuffisant est sauté, avec sa raison ; les autres sont ajoutés.
     */
    addMany(accountId: string, rawItems: unknown) {
      if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 20) {
        throw new CartError(400, 'invalid_items', 'items doit être une liste de 1 à 20 produits.');
      }
      const added: { productId: string; quantity: number }[] = [];
      const skipped: { productId: string; code: string; message: string }[] = [];
      for (const raw of rawItems as { productId?: unknown; quantity?: unknown }[]) {
        const productId = typeof raw?.productId === 'string' ? raw.productId : '';
        const quantity = raw?.quantity ?? 1;
        try {
          this.add(accountId, productId, quantity);
          added.push({ productId, quantity: Number(quantity) });
        } catch (err) {
          if (!(err instanceof CartError)) throw err;
          skipped.push({ productId, code: err.code, message: err.message });
        }
      }
      return { cart: read(accountId), added, skipped };
    },
    clear(actorId: string): Cart {
      db.prepare('DELETE FROM cart_items WHERE account_id = ?').run(ownerOf(actorId));
      return read(actorId);
    },
  };
}

export type CartService = ReturnType<typeof createCartService>;
