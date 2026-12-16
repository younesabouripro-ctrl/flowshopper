import type { DB } from '../db/database.js';

/**
 * Préférences déclarées par le villageois (CONTRACT.md §6) : régimes, allergènes, rayons préférés.
 * Seul ce qu'il déclare est gardé et envoyé au service ; rien n'est déduit.
 */
export const DIETS = ['vegetarian', 'vegan', 'gluten_free'] as const;

export interface Preferences {
  diets: string[];
  allergens: string[];
  favoriteCategories: string[];
}

export class PreferencesError extends Error {
  constructor(message: string) {
    super(message);
  }
}

/** Valeurs proposées : les allergènes et les rayons viennent du catalogue lui-même. */
export function preferenceOptions(db: DB) {
  const allergens = new Set<string>();
  for (const row of db.prepare("SELECT allergens FROM products WHERE allergens IS NOT NULL AND allergens != '[]'").all() as {
    allergens: string;
  }[]) {
    for (const a of JSON.parse(row.allergens) as string[]) allergens.add(a);
  }
  const categories = (db.prepare('SELECT DISTINCT subcategory FROM products ORDER BY category, subcategory').all() as {
    subcategory: string;
  }[]).map((r) => r.subcategory);
  return { diets: [...DIETS], allergens: [...allergens].sort(), categories };
}

export function createPreferencesService(db: DB) {
  const options = () => preferenceOptions(db);

  function clean(raw: unknown, allowed: string[], field: string): string[] {
    if (!Array.isArray(raw)) throw new PreferencesError(`${field} doit être une liste.`);
    const unknown = raw.filter((v) => typeof v !== 'string' || !allowed.includes(v));
    if (unknown.length) throw new PreferencesError(`Valeur inconnue pour ${field} : ${unknown.map(String).join(', ')}.`);
    return [...new Set(raw as string[])];
  }

  return {
    options,

    get(villagerId: string): Preferences {
      const row = db
        .prepare('SELECT declared_diets, declared_allergens, favorite_categories FROM villagers WHERE id = ?')
        .get(villagerId) as { declared_diets: string; declared_allergens: string; favorite_categories: string } | undefined;
      if (!row) return { diets: [], allergens: [], favoriteCategories: [] };
      return {
        diets: JSON.parse(row.declared_diets),
        allergens: JSON.parse(row.declared_allergens),
        favoriteCategories: JSON.parse(row.favorite_categories),
      };
    },

    /** Remplace les préférences et les marque « à envoyer au service ». */
    set(villagerId: string, body: unknown): Preferences {
      const b = (body ?? {}) as Record<string, unknown>;
      const o = options();
      const prefs: Preferences = {
        diets: clean(b.diets ?? [], o.diets, 'diets'),
        allergens: clean(b.allergens ?? [], o.allergens, 'allergens'),
        favoriteCategories: clean(b.favoriteCategories ?? [], o.categories, 'favoriteCategories'),
      };
      db.prepare(
        `INSERT INTO villagers (id, declared_diets, declared_allergens, favorite_categories, prefs_pending)
         VALUES (@id, @diets, @allergens, @categories, 1)
         ON CONFLICT(id) DO UPDATE SET declared_diets = @diets, declared_allergens = @allergens,
           favorite_categories = @categories, prefs_pending = 1`,
      ).run({
        id: villagerId,
        diets: JSON.stringify(prefs.diets),
        allergens: JSON.stringify(prefs.allergens),
        categories: JSON.stringify(prefs.favoriteCategories),
      });
      return prefs;
    },
  };
}

export type PreferencesService = ReturnType<typeof createPreferencesService>;
