const ALLERGENS: Record<string, string> = {
  celery: 'céleri',
  crustaceans: 'crustacés',
  eggs: 'œufs',
  fish: 'poisson',
  gluten: 'gluten',
  milk: 'lait',
  molluscs: 'mollusques',
  mustard: 'moutarde',
  nuts: 'fruits à coque',
  peanuts: 'arachides',
  sesame: 'sésame',
  soy: 'soja',
  sulphites: 'sulfites',
};

const LABELS: Record<string, string> = {
  ecolabel: 'Écolabel',
  fragrance_free: 'Sans parfum',
  gluten_free: 'Sans gluten',
  lactose_free: 'Sans lactose',
  organic: 'Bio',
  sugar_free: 'Sans sucre',
  vegan: 'Végan',
  vegetarian: 'Végétarien',
};

const BASIS: Record<string, string> = {
  'per kg': 'le kilo',
  'per L': 'le litre',
  'per piece': 'la pièce',
};

const UNITS: Record<string, string> = { piece: 'pièce', g: 'g', ml: 'ml' };

const CATEGORIES: Record<string, string> = {
  Food: 'Alimentation',
  Beverages: 'Boissons',
  Household: 'Maison',
  'Personal Care': 'Hygiène & beauté',
  Baby: 'Bébé',
  Pet: 'Animaux',
  Bakery: 'Boulangerie',
  'Dairy & Eggs': 'Produits laitiers & œufs',
  Frozen: 'Surgelés',
  'Fruits & Vegetables': 'Fruits & légumes',
  'Meat & Fish': 'Viande & poisson',
  Pantry: 'Épicerie',
  'Snacks & Sweets': 'Snacks & sucreries',
  'Juices & Smoothies': 'Jus & smoothies',
  'Water & Soft Drinks': 'Eaux & sodas',
  Cleaning: 'Entretien',
  'Paper & Kitchen': 'Papier & cuisine',
  'Hair & Body': 'Cheveux & corps',
  Hygiene: 'Hygiène',
  'Oral Care': 'Hygiène bucco-dentaire',
};

export const categoryLabel = (name: string) => CATEGORIES[name] ?? name;

const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

export const formatAmount = (value: number) => number.format(value);

export const formatBells = (value: number) => `${formatAmount(value)} clochettes`;

export const formatUnitPrice = (value: number, basis: string) => `${formatBells(value)} ${BASIS[basis] ?? basis}`;

export const formatSize = (size: number, unit: string) =>
  unit === 'piece' ? `${size} ${size > 1 ? 'pièces' : 'pièce'}` : `${number.format(size)} ${UNITS[unit] ?? unit}`;

export const allergenLabel = (code: string) => ALLERGENS[code] ?? code;

const DIETS: Record<string, string> = { vegetarian: 'Végétarien', vegan: 'Vegan', gluten_free: 'Sans gluten' };
export const dietLabel = (code: string) => DIETS[code] ?? code;
export const productLabel = (code: string) => LABELS[code] ?? code;

export function describeAllergens(allergens: string[] | null): string {
  if (allergens === null) return 'Allergènes non renseignés : vérifiez l’emballage';
  if (allergens.length === 0) return 'Aucun allergène déclaré';
  return `Contient : ${allergens.map(allergenLabel).join(', ')}`;
}

export function stockStatus(stock: number): { text: string; tone: 'ok' | 'low' | 'out' } {
  if (stock <= 0) return { text: 'Rupture de stock', tone: 'out' };
  if (stock < 10) return { text: `Plus que ${stock} en stock`, tone: 'low' };
  return { text: 'En stock', tone: 'ok' };
}

/** Nom sans la marque en tête (la marque est déjà affichée juste au-dessus). */
export function shortName(name: string, brand: string): string {
  return name.startsWith(`${brand} `) ? name.slice(brand.length + 1) : name;
}

const longDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** « 2025-11-01 » → « 1 novembre 2025 » */
export function formatDate(isoDay: string): string {
  const time = Date.parse(`${isoDay}T00:00:00Z`);
  return Number.isNaN(time) ? isoDay : longDate.format(time);
}

export const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
