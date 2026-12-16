import { randomUUID } from 'node:crypto';
import { CONSENT_MIX, type Profile, type Random, SEARCH_TERMS } from './profiles.js';

/** Ce que le site renvoie (seulement les champs utiles au simulateur). */
interface RecoResponse {
  feature: string;
  items: { product: { id: string; stock: number } }[];
}
interface ProductPage {
  total: number;
  items: { id: string; stock: number }[];
}

export interface SessionResult {
  profile: Profile['name'];
  villager: string | null;
  consent: { personalization: boolean; analytics: boolean };
  requests: number;
  events: number;
  accepted: number;
  rejected: number;
  errors: string[];
}

export interface SimulatorOptions {
  site: string;
  key: string;
  /** Pause moyenne entre deux actions, en ms (0 = le plus vite possible) */
  delayMs: number;
  fetchImpl?: typeof fetch;
}

const purposeOf = (type: string) => (type === 'feature_used' ? 'analytics' : type === 'order_placed' ? null : 'personalization');

/**
 * Une session simulée : appelle l'API du site comme le ferait le navigateur, et envoie les mêmes événements,
 * marqués « simulated ». Comme le vrai site, elle n'envoie rien sans le consentement correspondant.
 */
export async function runSession(profile: Profile, rnd: Random, opts: SimulatorOptions): Promise<SessionResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const mix = rnd.weighted(CONSENT_MIX);
  const consent = { personalization: mix.personalization, analytics: mix.analytics };
  const sessionId = `sim-${randomUUID()}`;
  const result: SessionResult = { profile: profile.name, villager: null, consent, requests: 0, events: 0, accepted: 0, rejected: 0, errors: [] };
  let cookie = '';
  let queue: Record<string, unknown>[] = [];

  const pause = () => (opts.delayMs > 0 ? new Promise((r) => setTimeout(r, opts.delayMs * (0.5 + rnd.next()))) : Promise.resolve());

  async function call<T>(path: string, init: RequestInit = {}): Promise<T | null> {
    result.requests += 1;
    try {
      const res = await fetchImpl(`${opts.site}${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(init.headers ?? {}) },
      });
      if (!res.ok) {
        result.errors.push(`${path} → ${res.status}`);
        return null;
      }
      return (await res.json()) as T;
    } catch (err) {
      result.errors.push(`${path} → ${(err as Error).message}`);
      return null;
    }
  }

  async function flush() {
    if (queue.length === 0) return;
    const batch = queue;
    queue = [];
    const res = await call<{ accepted: number; rejected: unknown[] }>('/api/events', { method: 'POST', body: JSON.stringify({ events: batch }) });
    if (res) {
      result.accepted += res.accepted;
      result.rejected += res.rejected.length;
    }
  }

  function track(type: string, data: Record<string, unknown> = {}) {
    const purpose = purposeOf(type);
    if (purpose && !consent[purpose]) return; // comme le vrai site : rien sans consentement
    queue.push({ type, session_id: sessionId, occurred_at: new Date().toISOString(), user_id: result.villager, simulated: true, ...data });
    result.events += 1;
  }

  async function recommendations(feature: string, extra = '') {
    const res = await call<RecoResponse>(`/api/recommendations/${feature}?k=4${extra}`);
    const items = res?.items ?? [];
    if (items.length > 0) track('recommendation_shown', { feature: res!.feature, product_ids: items.map((i) => i.product.id) });
    return { served: res?.feature ?? feature, items };
  }

  async function view(id: string) {
    await call(`/api/products/${id}`);
    track('product_viewed', { product_id: id });
    await pause();
    return recommendations('similar', `&productId=${id}`);
  }

  async function search() {
    const query = rnd.pick(SEARCH_TERMS);
    const page = await call<ProductPage>(`/api/products?q=${encodeURIComponent(query)}`);
    track('search_performed', { query, result_count: page?.total ?? 0 });
    track('feature_used', { feature_name: 'search' });
    await pause();
    return page?.items ?? [];
  }

  const add = (id: string, source: string, quantity = 1) => track('cart_item_added', { product_id: id, quantity, source });
  const inStock = <T extends { stock: number }>(list: T[]) => list.filter((p) => p.stock > 0);

  // Connexion : session du simulateur pour un villageois de l'historique (son code, son panier et ses choix ne changent pas)
  if (profile.signedIn) {
    // Un villageois effacé (« Mes données ») n'existe plus : on en tire un autre.
    for (let attempt = 0; attempt < 5 && !result.villager; attempt++) {
      const villager = rnd.villager();
      result.requests += 1;
      let res: Response;
      try {
        res = await fetchImpl(`${opts.site}/api/simulator/session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Simulator-Key': opts.key },
          body: JSON.stringify({ villagerId: villager, ...consent }),
        });
      } catch (err) {
        result.errors.push(`site injoignable (${(err as Error).message})`);
        return result;
      }
      const body = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
      if (res.ok && body.token) {
        cookie = `fs_session=${body.token}`;
        result.villager = villager;
      } else if (body.error === 'unknown_villager') {
        continue;
      } else {
        result.errors.push(
          res.status === 403 ? 'clé du simulateur refusée (SIMULATOR_KEY différent du site)' : 'route du simulateur absente (SIMULATOR_KEY vide côté site)',
        );
        return result;
      }
    }
    if (!result.villager) return result;
  }

  // Page d'accueil : le site demande les mêmes blocs que pour un vrai villageois
  const personal = profile.signedIn && consent.personalization;
  const home = personal ? await recommendations('buy_again') : await recommendations('popular');
  await pause();

  if (profile.name === 'habitue') {
    for (const [i, item] of home.items.entries()) {
      if (i >= 2 || !rnd.chance(0.6)) continue;
      track('recommendation_clicked', { feature: home.served, product_id: item.product.id, position: i + 1 });
      await view(item.product.id);
      if (rnd.chance(0.7)) add(item.product.id, 'recommendation');
    }
    if (personal) {
      const picked = await recommendations('picked_for_you');
      if (picked.items.length > 0 && rnd.chance(0.2)) {
        track('recommendation_dismissed', { feature: picked.served, product_id: picked.items[0].product.id, position: 1 });
      }
      const usual = await recommendations('usual', '&k=6');
      if (usual.items.length > 0 && rnd.chance(0.6)) {
        for (const item of usual.items) add(item.product.id, 'usual_basket');
        track('feature_used', { feature_name: 'usual_basket_add_all' });
      }
    }
  }

  if (profile.name === 'explorateur') {
    const categories = (await call<{ name: string }[]>('/api/categories')) ?? [];
    for (let c = 0; c < 2 && categories.length > 0; c++) {
      const category = rnd.pick(categories).name;
      track('feature_used', { feature_name: 'category_filter' });
      const page = await call<ProductPage>(`/api/products?category=${encodeURIComponent(category)}&offset=${rnd.int(0, 2) * 24}`);
      for (const p of inStock(page?.items ?? []).slice(0, rnd.int(2, 4))) {
        const similar = await view(p.id);
        if (similar.items.length > 0 && rnd.chance(0.25)) {
          const pos = rnd.int(1, similar.items.length);
          track('recommendation_clicked', { feature: similar.served, product_id: similar.items[pos - 1].product.id, position: pos });
          await view(similar.items[pos - 1].product.id);
        }
        if (profile.signedIn && rnd.chance(0.35)) add(p.id, 'product_page');
      }
    }
    for (let s = rnd.int(1, 2); s > 0; s--) {
      const found = inStock(await search());
      if (found.length > 0 && rnd.chance(0.5)) add(found[0].id, 'catalog');
    }
    if (rnd.chance(0.2) && home.items[0]) track('cart_item_removed', { product_id: home.items[0].product.id, quantity: 1 });
  }

  if (profile.name === 'presse') {
    for (let d = rnd.int(1, 2), i = 0; i < d && i < home.items.length; i++) {
      track('recommendation_dismissed', { feature: home.served, product_id: home.items[i].product.id, position: i + 1 });
    }
    const found = inStock(await search());
    if (found.length > 0) add(found[0].id, 'catalog');
  }

  if (profile.name === 'visiteur') {
    for (const item of home.items.slice(0, rnd.int(1, 3))) await view(item.product.id);
    if (rnd.chance(0.4)) await search();
  }

  await flush();
  return result;
}
