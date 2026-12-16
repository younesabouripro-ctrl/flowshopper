/**
 * Visuel d'un produit quand il n'a pas de photo : un pictogramme choisi d'après son nom,
 * sur un fond coloré propre à son rayon. Aucun fichier à télécharger, tout reste en local.
 * Les pictogrammes sont des emoji courants (Unicode 12 au plus), affichés partout.
 */
type Rule = [RegExp, string];

// Du plus précis au plus général : la première règle qui correspond gagne.
const RULES: Rule[] = [
  // 1. Bébé et animaux (« baby shampoo », « dog food chicken »…)
  [/diaper/i, '🧷'],
  [/baby wipes/i, '🧻'],
  [/baby (cereal|puree)|puree/i, '🥣'],
  [/baby shampoo/i, '🧴'],
  [/cat (litter|food)/i, '🐈'],
  [/dog (food|treats)/i, '🐕'],
  [/fish food/i, '🐠'],
  [/bird seed/i, '🐦'],
  // 2. Maison, hygiène et beauté (« lemon dishwashing liquid », « hand cream »…)
  [/trash bags|freezer bags/i, '🛍️'],
  [/dishwasher/i, '🍽️'],
  [/laundry|detergent|softener/i, '🧺'],
  [/dishwashing|sponge|cloth/i, '🧽'],
  [/gloves/i, '🧤'],
  [/air freshener/i, '🌸'],
  [/batter(y|ies)/i, '🔋'],
  [/toilet paper|tissues|napkins|paper towels/i, '🧻'],
  [/foil|baking paper|cling film/i, '📜'],
  [/bleach|cleaner|descaler|stain/i, '🧴'],
  [/toothbrush|toothpaste|floss|mouthwash/i, '🦷'],
  [/razor|shaving/i, '🪒'],
  [/lip balm/i, '💄'],
  [/sunscreen/i, '☀️'],
  [/bar soap|hand soap/i, '🧼'],
  [/cotton|sanitary pads|tampons/i, '🌸'],
  [/shower gel|shampoo|conditioner|lotion|hand cream|hair gel|deodorant/i, '🧴'],
  // 3. Boissons (« peppermint tea bags », « apple juice »…)
  [/coconut water/i, '🥥'],
  [/iced coffee/i, '🥤'],
  [/iced tea|syrup/i, '🍹'],
  [/kombucha|tea bags/i, '🍵'],
  [/coffee/i, '☕'],
  [/lemonade/i, '🍋'],
  [/beer/i, '🍺'],
  [/\bcola\b|smoothie/i, '🥤'],
  [/juice/i, '🧃'],
  [/sparkling water|still water/i, '💧'],
  // 4. Boulangerie
  [/baguette/i, '🥖'],
  [/croissant/i, '🥐'],
  [/muffin/i, '🧁'],
  [/pita/i, '🥙'],
  [/tortilla/i, '🌯'],
  [/cracker|rice cake/i, '🍘'],
  [/\bbread\b|brioche|rusk/i, '🍞'],
  // 5. Desserts, puis snacks et sucreries (« chocolate ice cream », « butter biscuits »…)
  [/ice cream/i, '🍨'],
  [/sorbet/i, '🍧'],
  [/custard/i, '🍮'],
  [/biscuit/i, '🍪'],
  [/chips/i, '🥔'],
  [/popcorn/i, '🍿'],
  [/pretzel/i, '🥨'],
  [/olives/i, '🍸'],
  [/candy|gums|licorice|mints/i, '🍬'],
  [/cereal bar|chocolate|dark/i, '🍫'],
  [/peanut butter/i, '🥜'],
  // 6. Surgelés
  [/fish fingers/i, '🐟'],
  [/fries/i, '🍟'],
  [/pizza/i, '🍕'],
  [/shrimp/i, '🍤'],
  [/lasagna/i, '🍝'],
  [/nuggets/i, '🍗'],
  [/mixed berries/i, '🍓'],
  [/\bpeas\b|mixed vegetables|broccoli/i, '🥦'],
  // Conserves, soupes, sauces, confitures, céréales (avant la crème et les fruits)
  [/soup/i, '🍲'],
  [/canned|stock cubes|mayonnaise|pasta sauce|mustard|lentils|beans\b/i, '🥫'],
  [/\bjam\b|honey\b/i, '🍯'],
  [/cereal|flakes|muesli|oats/i, '🥣'],
  // 7. Crèmerie
  [/eggs/i, '🥚'],
  [/\bbutter\b/i, '🧈'],
  [/cheese/i, '🧀'],
  [/yogurt/i, '🥣'],
  [/milk|drink|cream|crème/i, '🥛'],
  // 8. Fruits et légumes
  [/watermelon/i, '🍉'],
  [/pineapple/i, '🍍'],
  [/granny smith/i, '🍏'],
  [/apple/i, '🍎'],
  [/pear/i, '🍐'],
  [/orange/i, '🍊'],
  [/lemon/i, '🍋'],
  [/banana/i, '🍌'],
  [/strawberr/i, '🍓'],
  [/blueberr|grapes|raisins?\b/i, '🍇'],
  [/kiwi/i, '🥝'],
  [/mango/i, '🥭'],
  [/avocado/i, '🥑'],
  [/ketchup|tomato/i, '🍅'],
  [/potato/i, '🥔'],
  [/carrot/i, '🥕'],
  [/mushroom/i, '🍄'],
  [/lettuce|salad|spinach|leek/i, '🥬'],
  [/zucchini|cucumber/i, '🥒'],
  [/bell pepper/i, '🌶️'],
  [/garlic/i, '🧄'],
  [/onion/i, '🧅'],
  [/basil|cilantro|mint\b|parsley|pesto|oregano/i, '🌿'],
  [/sweet corn/i, '🌽'],
  // 9. Viande, poisson, alternatives
  [/bacon/i, '🥓'],
  [/sausage/i, '🌭'],
  [/burger/i, '🍔'],
  [/chicken/i, '🍗'],
  [/ham/i, '🍖'],
  [/salmon|cod|tuna/i, '🐟'],
  [/beef|steak|pork/i, '🥩'],
  [/mussels/i, '🦪'],
  [/tofu/i, '🥡'],
  // 10. Épicerie
  [/noodles|udon/i, '🍜'],
  [/rice\b|quinoa|couscous/i, '🍚'],
  [/spaghetti|fusilli|tagliatelle|penne|farfalle|pasta/i, '🍝'],
  [/oil|vinegar|soy sauce/i, '🍶'],
  [/hazelnut spread/i, '🍫'],
  [/flour|baking powder/i, '🌾'],
  [/sugar/i, '🍬'],
  [/salt|pepper|cinnamon|curry|paprika|turmeric|cumin/i, '🧂'],
  [/almond|cashew|nuts|peanut|walnut/i, '🥜'],
  [/dried/i, '🍇'],
];

// Si aucun mot ne correspond : pictogramme du rayon.
const BY_SUBCATEGORY: Record<string, string> = {
  Bakery: '🍞',
  'Dairy & Eggs': '🥛',
  Frozen: '❄️',
  'Fruits & Vegetables': '🥕',
  'Meat & Fish': '🍗',
  Pantry: '🥫',
  'Snacks & Sweets': '🍪',
  'Juices & Smoothies': '🧃',
  'Water & Soft Drinks': '🥤',
  Cleaning: '🧽',
  'Paper & Kitchen': '🧻',
  'Hair & Body': '🧴',
  Hygiene: '🧴',
  'Oral Care': '🦷',
  Baby: '🍼',
  Pet: '🐾',
};

// Fond doux par rayon (contraste non nécessaire : le pictogramme est décoratif).
const TONES: Record<string, string> = {
  Food: 'tone-food',
  Beverages: 'tone-drinks',
  Household: 'tone-home',
  'Personal Care': 'tone-care',
  Baby: 'tone-baby',
  Pet: 'tone-pet',
};

export function productEmoji(name: string, subcategory: string): string {
  for (const [pattern, emoji] of RULES) {
    if (pattern.test(name)) return emoji;
  }
  return BY_SUBCATEGORY[subcategory] ?? '🛒';
}

export const categoryTone = (category: string) => TONES[category] ?? 'tone-food';

export const CATEGORY_ICONS: Record<string, string> = {
  Food: '🥖',
  Beverages: '🧃',
  Household: '🧽',
  'Personal Care': '🧴',
  Baby: '🍼',
  Pet: '🐾',
};

/** Code d'un emoji pour son fichier (« 🥖 » → « 1f956 »), sans le sélecteur de variante. */
const emojiCode = (emoji: string) =>
  [...emoji]
    .map((c) => c.codePointAt(0)!)
    .filter((cp) => cp !== 0xfe0f)
    .map((cp) => cp.toString(16))
    .join('-');

/**
 * Illustration 3D du produit (Fluent Emoji 3D, licence MIT), copiée dans web/public/produits :
 * même règle que le pictogramme, mais une image en relief, comme une photo de studio.
 */
export const productImage = (name: string, subcategory: string) => `/produits/${emojiCode(productEmoji(name, subcategory))}.webp`;
export const emojiImage = (emoji: string) => `/produits/${emojiCode(emoji)}.webp`;

const PASTEL_ORDER = ['rose', 'ciel', 'menthe', 'lilas', 'peche', 'citron'];

/**
 * Fond pastel derrière l'emballage. Chaque produit a le sien (calculé à partir de son nom, donc stable),
 * pour que la grille soit colorée comme une page de photos produit.
 */
export const pastelFor = (name: string) => {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `bg-${PASTEL_ORDER[h % PASTEL_ORDER.length]}`;
};
