import type { Cart, CartBatchResult, Category, MyData, Payment, Savings, SharedCart, Preferences, PreferencesWithOptions, OrderDetail, OrderSummary, Product, ProductPage, RecoFeature, Recommendations } from './types';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Code d'erreur stable renvoyé par le serveur (ex. « pin_not_set »), et le reste de la réponse. */
    public code: string | null = null,
    public data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

async function readJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Erreur ${res.status}`;
    let body: Record<string, unknown> = {};
    try {
      body = await res.json();
      if (typeof body?.message === 'string') message = body.message;
    } catch {
      /* corps non JSON : on garde le message par défaut */
    }
    throw new ApiError(res.status, message, typeof body?.error === 'string' ? body.error : null, body ?? {});
  }
  return res.json() as Promise<T>;
}

/** Réseau injoignable (hors ligne) : une erreur en français, reconnue par le mode hors ligne (code « offline »). */
async function request(url: string, init: RequestInit) {
  try {
    return await fetch(url, init);
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new ApiError(0, 'Vous êtes hors ligne : cette action demande une connexion.', 'offline');
  }
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  return readJson<T>(await request(url, { signal, headers: { Accept: 'application/json' } }));
}

export async function sendJson<T>(method: 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<T> {
  return readJson<T>(
    await request(url, {
      method,
      // Sans corps (DELETE), pas de Content-Type JSON : le serveur refuserait un JSON vide.
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

export const postJson = <T>(url: string, body: unknown = {}) => sendJson<T>('POST', url, body);

export interface ProductFilters {
  q?: string;
  category?: string;
  limit?: number;
  offset?: number;
}

export function fetchProducts(filters: ProductFilters, signal?: AbortSignal) {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.category) params.set('category', filters.category);
  params.set('limit', String(filters.limit ?? 24));
  params.set('offset', String(filters.offset ?? 0));
  return getJson<ProductPage>(`/api/products?${params}`, signal);
}

export const fetchProduct = (id: string, signal?: AbortSignal) =>
  getJson<Product>(`/api/products/${encodeURIComponent(id)}`, signal);

export const fetchCategories = (signal?: AbortSignal) => getJson<Category[]>('/api/categories', signal);

export const fetchMyOrders = (limit: number, offset: number, signal?: AbortSignal) =>
  getJson<{ total: number; items: OrderSummary[] }>(`/api/me/orders?limit=${limit}&offset=${offset}`, signal);

export const fetchMyOrder = (id: string, signal?: AbortSignal) =>
  getJson<OrderDetail>(`/api/me/orders/${encodeURIComponent(id)}`, signal);

export const fetchCart = (signal?: AbortSignal) => getJson<Cart>('/api/cart', signal);
export const addToCart = (productId: string, quantity = 1) => sendJson<Cart>('POST', '/api/cart/items', { productId, quantity });
export const setCartQuantity = (productId: string, quantity: number) =>
  sendJson<Cart>('PUT', `/api/cart/items/${encodeURIComponent(productId)}`, { quantity });
export const clearCart = () => sendJson<Cart>('DELETE', '/api/cart');

export function fetchRecommendations(
  feature: RecoFeature,
  opts: { k?: number; productId?: string; mode?: 'replace' } = {},
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ k: String(opts.k ?? 4) });
  if (opts.productId) params.set('productId', opts.productId);
  if (opts.mode) params.set('mode', opts.mode);
  return getJson<Recommendations>(`/api/recommendations/${feature}?${params}`, signal);
}

/** Ajoute plusieurs produits d'un coup ; les produits indisponibles sont sautés avec leur raison. */
export const addManyToCart = (items: { productId: string; quantity?: number }[]) =>
  postJson<CartBatchResult>('/api/cart/items/batch', { items });

export const fetchPreferences = (signal?: AbortSignal) => getJson<PreferencesWithOptions>('/api/me/preferences', signal);

/** synced : faux si le service de recommandation n'a pas encore été prévenu (il le sera plus tard). */
export const savePreferences = (prefs: Preferences) =>
  sendJson<Preferences & { synced: boolean }>('PUT', '/api/me/preferences', prefs);

export interface ConsentStatus {
  decided: boolean;
  personalization?: boolean;
  analytics?: boolean;
  version: string;
  updatedAt?: string;
}

export const fetchConsents = (signal?: AbortSignal) => getJson<ConsentStatus>('/api/me/consents', signal);
export const saveConsents = (choice: { personalization: boolean; analytics: boolean }) =>
  sendJson<ConsentStatus>('PUT', '/api/me/consents', choice);

export const fetchMyData = (signal?: AbortSignal) => getJson<MyData>('/api/me/data', signal);

/** Efface le compte du villageois connecté ; `confirm` est son identifiant, retapé par lui. */
export const eraseMyAccount = (confirm: string) =>
  sendJson<{ erased: true; ordersKept: number; eventsDeleted: number; serviceDone: boolean }>('DELETE', '/api/me', { confirm });

// Paiement (PAYMENT.md) : la page Stripe s'ouvre dans le même onglet ; la commande n'est confirmée que par le webhook.
export const startCheckout = (sessionId: string) => postJson<{ paymentId: string; url: string }>('/api/checkout', { session_id: sessionId });
export const fetchPayment = (id: string, signal?: AbortSignal) => getJson<Payment>(`/api/checkout/${encodeURIComponent(id)}`, signal);
export const cancelPayment = (id: string) => postJson<Payment>(`/api/checkout/${encodeURIComponent(id)}/cancel`);

/** Quitte le site pour la page de paiement (remplaçable dans les tests). */
export const browser = { goTo: (url: string) => window.location.assign(url) };

// Aide au budget (bonus) : le budget reste sur le compte du villageois, jamais envoyé au service de recommandation.
export const fetchBudget = (signal?: AbortSignal) => getJson<{ budgetBells: number | null }>('/api/me/budget', signal);
export const saveBudget = (budgetBells: number | null) => sendJson<{ budgetBells: number | null }>('PUT', '/api/me/budget', { budgetBells });
export const fetchSavings = (signal?: AbortSignal) => getJson<Savings>('/api/cart/savings', signal);
export const replaceInCart = (from: string, to: string) => postJson<{ cart: Cart; quantity: number }>('/api/cart/replace', { from, to });

// Panier partagé (bonus) : seul le créateur paie ; les autres retrouvent leur panier en quittant le partage.
export const fetchSharedCart = (signal?: AbortSignal) => getJson<{ shared: SharedCart | null }>('/api/shared-cart', signal);
export const openSharedCart = () => postJson<{ shared: SharedCart }>('/api/shared-cart');
export const joinSharedCart = (code: string) => postJson<{ shared: SharedCart }>('/api/shared-cart/join', { code });
export const leaveSharedCart = () => postJson<{ shared: null }>('/api/shared-cart/leave');
