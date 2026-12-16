/**
 * Client du service de recommandation de l'équipe AI (CONTRACT.md §5).
 * Règle d'or : la boutique marche toujours sans lui. Lenteur, panne ou réponse
 * inattendue donnent un résultat « indisponible », jamais une exception.
 */
export const RECO_FEATURES = ['popular', 'usual', 'buy_again', 'similar', 'picked_for_you', 'cold_start'] as const;
export type RecoFeature = (typeof RECO_FEATURES)[number];

export interface RecoItem {
  product_id: string;
  name: string;
  score: number;
  reason: string;
}

export type RecoResult =
  | { ok: true; items: RecoItem[] }
  /** code : un code du contrat (no_history, warming_up…), ou timeout / unavailable / bad_response */
  | { ok: false; code: string };

export interface RecoParams {
  user_id?: string;
  product_id?: string;
  category?: string;
  mode?: 'similar' | 'replace';
  k: number;
}

export interface RecoClient {
  enabled: boolean;
  recommend(feature: RecoFeature, params: RecoParams): Promise<RecoResult>;
  /** Réordonne des résultats de recherche pour un villageois ; null si le service ne répond pas à temps. */
  rerank(userId: string, productIds: string[]): Promise<string[] | null>;
}

const MAX_REASON = 120;

/** Garde seulement les éléments au format du contrat ; une raison trop longue est coupée. */
function cleanItems(raw: unknown): RecoItem[] | null {
  const items = (raw as { items?: unknown })?.items;
  if (!Array.isArray(items)) return null;
  return items
    .filter(
      (i): i is RecoItem =>
        typeof i === 'object' && i !== null && typeof i.product_id === 'string' && typeof i.reason === 'string',
    )
    .map((i) => ({
      product_id: i.product_id,
      name: typeof i.name === 'string' ? i.name : '',
      score: typeof i.score === 'number' ? i.score : 0,
      reason: i.reason.length > MAX_REASON ? `${i.reason.slice(0, MAX_REASON - 1)}…` : i.reason,
    }));
}

export function createRecoClient(opts: { baseUrl: string; timeoutMs: number; fetchImpl?: typeof fetch }): RecoClient {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const enabled = opts.baseUrl !== '';

  return {
    enabled,
    async recommend(feature, params) {
      if (!enabled) return { ok: false, code: 'unavailable' };
      const query = new URLSearchParams({ k: String(params.k) });
      for (const key of ['user_id', 'product_id', 'category', 'mode'] as const) {
        const value = params[key];
        if (value) query.set(key, value);
      }
      try {
        const res = await fetchImpl(`${opts.baseUrl}/recommendations/${feature}?${query}`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(opts.timeoutMs),
        });
        const body: unknown = await res.json().catch(() => null);
        if (!res.ok) {
          const code = (body as { error?: { code?: unknown } })?.error?.code;
          return { ok: false, code: typeof code === 'string' ? code : 'unavailable' };
        }
        const items = cleanItems(body);
        return items ? { ok: true, items } : { ok: false, code: 'bad_response' };
      } catch (err) {
        const name = (err as Error)?.name;
        return { ok: false, code: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'unavailable' };
      }
    },

    async rerank(userId, productIds) {
      if (!enabled || productIds.length < 2) return null;
      try {
        const res = await fetchImpl(`${opts.baseUrl}/search/rerank`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ user_id: userId, product_ids: productIds }),
          signal: AbortSignal.timeout(opts.timeoutMs),
        });
        if (!res.ok) return null;
        const ids = ((await res.json().catch(() => null)) as { product_ids?: unknown } | null)?.product_ids;
        // Le service doit rendre exactement les mêmes produits, seulement dans un autre ordre : sinon on l'ignore.
        if (!Array.isArray(ids) || ids.length !== productIds.length) return null;
        const expected = new Set(productIds);
        if (new Set(ids).size !== ids.length || !ids.every((id) => typeof id === 'string' && expected.has(id))) return null;
        return ids as string[];
      } catch {
        return null;
      }
    },
  };
}
