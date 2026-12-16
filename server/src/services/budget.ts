import type { DB } from '../db/database.js';
import { getProduct, rowToProduct } from '../db/products.js';
import type { Product } from '../types.js';
import { CartError, type CartService } from './cart.js';
import type { RecoClient } from './reco.js';

/**
 * Aide au budget (bonus Web) : le villageois fixe un budget de courses ; s'il le dépasse, le site propose
 * des produits équivalents moins chers, avec leur raison. Rien n'est remplacé sans son clic.
 * Le budget reste sur son compte : il n'est jamais envoyé au service de recommandation.
 */
export const BUDGET_MIN = 50;
export const BUDGET_MAX = 1_000_000;
/** Nombre de lignes du panier étudiées (les plus chères d'abord) et de propositions rendues. */
const LINES_STUDIED = 8;
const MAX_SUGGESTIONS = 5;

/** Le type de produit, sans la marque ni la taille : « Coral Bay Gourmet Baguette 1 piece » → « Baguette ». */
export function productType(name: string, brand: string) {
  const withoutBrand = name.startsWith(brand) ? name.slice(brand.length) : name;
  return withoutBrand
    .trim()
    .replace(/\s+(pack of \d+|\d[\d.,]*\s*(g|kg|ml|cl|l|piece|pieces|pcs)\b).*$/i, '')
    .trim()
    .toLowerCase();
}

export interface Savings {
  budgetBells: number | null;
  totalBells: number;
  /** Négatif = dépassement. null sans budget. */
  remainingBells: number | null;
  suggestions: {
    replaces: { product: Product; quantity: number };
    product: Product;
    quantity: number;
    savingBells: number;
    /** « Même produit, autre marque » (catalogue) ou la raison donnée par le service de recommandation. */
    reason: string;
    source: 'recommendation' | 'catalog';
  }[];
  /** Avec toutes les propositions, le panier rentre-t-il dans le budget ? */
  fitsWithAll: boolean | null;
}

export class BudgetError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export function createBudgetService(db: DB, cart: CartService, reco?: RecoClient) {
  function get(villagerId: string): number | null {
    const row = db.prepare('SELECT budget_bells FROM accounts WHERE id = ?').get(villagerId) as { budget_bells: number | null } | undefined;
    return row?.budget_bells ?? null;
  }

  /** null retire le budget. */
  function set(villagerId: string, raw: unknown): number | null {
    if (raw === null) {
      db.prepare('UPDATE accounts SET budget_bells = NULL WHERE id = ?').run(villagerId);
      return null;
    }
    const value = Number(raw);
    if (!Number.isInteger(value) || value < BUDGET_MIN || value > BUDGET_MAX) {
      throw new BudgetError(400, 'invalid_budget', `Le budget doit être un nombre entier de clochettes, entre ${BUDGET_MIN} et ${BUDGET_MAX.toLocaleString('fr-FR')}.`);
    }
    db.prepare('UPDATE accounts SET budget_bells = ? WHERE id = ?').run(value, villagerId);
    return value;
  }

  /** Préférences déclarées : un produit de remplacement ne doit jamais aller contre elles. */
  function declared(villagerId: string) {
    const row = db.prepare('SELECT declared_diets, declared_allergens FROM villagers WHERE id = ?').get(villagerId) as
      | { declared_diets: string; declared_allergens: string }
      | undefined;
    return { diets: row ? (JSON.parse(row.declared_diets) as string[]) : [], allergens: row ? (JSON.parse(row.declared_allergens) as string[]) : [] };
  }

  /**
   * Acceptable à la place de `original` : en stock pour la quantité, moins cher, sans allergène déclaré
   * (allergènes non renseignés = refusé si le villageois en a déclaré, D-07), et garde les régimes que l'original respectait.
   */
  function acceptable(candidate: Product, original: Product, quantity: number, prefs: { diets: string[]; allergens: string[] }) {
    if (candidate.id === original.id || candidate.stock < quantity || candidate.priceBells >= original.priceBells) return false;
    if (prefs.allergens.length > 0) {
      if (candidate.allergens === null) return false;
      if (candidate.allergens.some((a) => prefs.allergens.includes(a))) return false;
    }
    return prefs.diets.every((d) => !original.labels.includes(d) || candidate.labels.includes(d));
  }

  /** Propositions moins chères pour le panier (service de recommandation si disponible, puis catalogue). */
  async function savings(villagerId: string, userIdForReco?: string): Promise<Savings> {
    const current = cart.read(villagerId);
    const budgetBells = get(villagerId);
    const prefs = declared(villagerId);
    const inCart = new Set(current.lines.map((l) => l.product.id));
    const lines = [...current.lines].sort((a, b) => b.lineTotalBells - a.lineTotalBells).slice(0, LINES_STUDIED);

    const perLine = await Promise.all(
      lines.map(async ({ product, quantity }) => {
        const candidates: Savings['suggestions'] = [];
        if (reco?.enabled) {
          const res = await reco.recommend('similar', { product_id: product.id, user_id: userIdForReco, mode: 'replace', k: 10 });
          if (res.ok) {
            for (const item of res.items) {
              const p = getProduct(db, item.product_id);
              if (p && !inCart.has(p.id) && acceptable(p, product, quantity, prefs)) {
                candidates.push({ replaces: { product, quantity }, product: p, quantity, savingBells: (product.priceBells - p.priceBells) * quantity, reason: item.reason, source: 'recommendation' });
              }
            }
          }
        }
        // Catalogue : le même type de produit, d'une autre marque, dans le même rayon.
        const type = productType(product.name, product.brand);
        const sameShelf = (db.prepare('SELECT * FROM products WHERE subcategory = ? AND id != ? AND price_bells < ?').all(
          product.subcategory,
          product.id,
          product.priceBells,
        ) as Parameters<typeof rowToProduct>[0][]).map(rowToProduct);
        for (const p of sameShelf) {
          if (productType(p.name, p.brand) === type && !inCart.has(p.id) && acceptable(p, product, quantity, prefs)) {
            candidates.push({ replaces: { product, quantity }, product: p, quantity, savingBells: (product.priceBells - p.priceBells) * quantity, reason: 'Même produit, autre marque.', source: 'catalog' });
          }
        }
        // La plus grosse économie ; à égalité, celle du service de recommandation.
        candidates.sort((a, b) => b.savingBells - a.savingBells || (a.source === 'recommendation' ? -1 : 1));
        return candidates[0] ?? null;
      }),
    );

    // Un même produit ne remplace pas deux lignes.
    const used = new Set<string>();
    const suggestions = perLine
      .filter((s): s is NonNullable<typeof s> => s !== null)
      .sort((a, b) => b.savingBells - a.savingBells)
      .filter((s) => (used.has(s.product.id) ? false : (used.add(s.product.id), true)))
      .slice(0, MAX_SUGGESTIONS);
    const remainingBells = budgetBells === null ? null : budgetBells - current.totalBells;
    const total = suggestions.reduce((n, s) => n + s.savingBells, 0);
    return {
      budgetBells,
      totalBells: current.totalBells,
      remainingBells,
      suggestions,
      fitsWithAll: budgetBells === null ? null : current.totalBells - total <= budgetBells,
    };
  }

  /** Remplace une ligne du panier par un autre produit, à la même quantité, en une seule fois. */
  function replace(villagerId: string, fromId: unknown, toId: unknown) {
    if (typeof fromId !== 'string' || typeof toId !== 'string' || fromId === toId) {
      throw new CartError(400, 'invalid_product', 'Indiquez le produit à remplacer et son remplaçant.');
    }
    const line = cart.read(villagerId).lines.find((l) => l.product.id === fromId);
    if (!line) throw new CartError(404, 'not_in_cart', 'Ce produit n’est plus dans votre panier.');
    return db.transaction(() => {
      cart.add(villagerId, toId, line.quantity); // vérifie le stock ; lève une erreur sans rien changer sinon
      cart.setQuantity(villagerId, fromId, 0);
      return { cart: cart.read(villagerId), quantity: line.quantity };
    })();
  }

  return { get, set, savings, replace };
}

export type BudgetService = ReturnType<typeof createBudgetService>;
