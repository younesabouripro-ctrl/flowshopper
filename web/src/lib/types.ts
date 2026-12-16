export interface Product {
  id: string;
  name: string;
  brand: string;
  category: string;
  subcategory: string;
  description: string;
  size: number;
  unit: string;
  priceBells: number;
  unitPriceBells: number;
  unitPriceBasis: string;
  labels: string[];
  /** null = allergènes non renseignés : jamais présenté comme « sans allergène ». */
  allergens: string[] | null;
  stock: number;
  nutrition: {
    energyKcal: number | null;
    fatG: number | null;
    saturatedFatG: number | null;
    sugarsG: number | null;
    saltG: number | null;
    proteinG: number | null;
    fiberG: number | null;
  };
  nutriscore: string | null;
  /** Photo du produit si elle existe, sinon le site affiche un visuel. */
  imageUrl?: string | null;
}

export interface ProductPage {
  total: number;
  items: Product[];
  /** Vrai quand le service a réordonné la recherche selon les habitudes du villageois. */
  reranked?: boolean;
}

export interface CartBatchResult {
  cart: Cart;
  added: { productId: string; quantity: number }[];
  skipped: { productId: string; code: string; message: string }[];
}

export interface Category {
  name: string;
  count: number;
  subcategories: { name: string; count: number }[];
}

export interface OrderSummary {
  id: string;
  number: number;
  date: string; // AAAA-MM-JJ
  lineCount: number;
  itemCount: number;
  totalBells: number;
}

export interface OrderDetail extends OrderSummary {
  lines: { product: Product; quantity: number; lineTotalBells: number }[];
}

/** Paiement Stripe (mode test) : la commande n'existe qu'une fois le webhook reçu (status « paid »). */
export type PaymentStatus = 'pending' | 'paid' | 'cancelled' | 'failed' | 'refunded' | 'refund_failed';

export interface Payment {
  id: string;
  status: PaymentStatus;
  orderId: string | null;
  totalBells: number;
  itemCount: number;
  failure: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Cart {
  /** addedBy : dans un panier partagé, le villageois qui a ajouté la ligne (null = le propriétaire). */
  lines: { product: Product; quantity: number; lineTotalBells: number; addedBy?: string | null }[];
  itemCount: number;
  totalBells: number;
}

/** Features du service de recommandation (CONTRACT.md §5). */
export type RecoFeature = 'popular' | 'usual' | 'buy_again' | 'similar' | 'picked_for_you' | 'cold_start';

export interface Recommendations {
  /** Feature réellement servie : « cold_start » quand le villageois n'a pas encore d'historique. */
  feature: RecoFeature;
  fallback: boolean;
  items: { product: Product; reason: string }[];
  /** Présent quand le service n'a pas répondu (lent, en panne, en démarrage). */
  unavailable?: string;
}

/** Préférences déclarées par le villageois (CONTRACT.md §6). */
export interface Preferences {
  diets: string[];
  allergens: string[];
  favoriteCategories: string[];
}

export interface PreferencesWithOptions extends Preferences {
  options: { diets: string[]; allergens: string[]; categories: string[] };
}

export interface MyDataEvent {
  type: string;
  occurredAt: string;
  productId: string | null;
  productName: string | null;
  detail: string | null;
  /** sent : reçu par le service ; pending : pas encore envoyé ; refused : refusé par le service ; site : reste sur le site */
  sharing: 'sent' | 'pending' | 'refused' | 'site';
}

export interface MyData {
  account: { id: string; createdAt: string | null };
  orders: number;
  cartItems: number;
  preferences: Preferences;
  consents: { personalization: boolean; analytics: boolean; updatedAt: string } | null;
  events: { total: number; sentToService: number; pending: number; siteOnly: number; latest: MyDataEvent[]; limit: number };
}

/** Aide au budget (bonus) : propositions moins chères pour le panier. */
export interface Savings {
  budgetBells: number | null;
  totalBells: number;
  /** Négatif = budget dépassé ; null sans budget. */
  remainingBells: number | null;
  suggestions: {
    replaces: { product: Product; quantity: number };
    product: Product;
    quantity: number;
    savingBells: number;
    reason: string;
    source: 'recommendation' | 'catalog';
  }[];
  fitsWithAll: boolean | null;
}

/** Panier partagé (bonus) : le panier du créateur, rempli à plusieurs. */
export interface SharedCart {
  code: string;
  owner: string;
  members: string[];
  role: 'owner' | 'member';
}
