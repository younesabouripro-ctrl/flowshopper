import type { FastifyInstance } from 'fastify';
import type { DB } from '../db/database.js';
import { getProduct } from '../db/products.js';
import type { Product } from '../types.js';
import type { AuthService } from '../services/auth.js';
import type { ConsentService } from '../services/consents.js';
import type { ImageIndex } from '../services/images.js';
import { RECO_FEATURES, type RecoClient, type RecoFeature } from '../services/reco.js';
import { SESSION_COOKIE } from './auth.js';

/** Features qui ont besoin de l'historique du villageois connecté. */
const PERSONAL: RecoFeature[] = ['usual', 'buy_again', 'picked_for_you', 'cold_start'];
/** Sans historique (nouveau villageois), ces features passent à « Pour bien commencer ». */
const FALLBACK_TO_COLD_START: RecoFeature[] = ['usual', 'buy_again', 'picked_for_you'];

interface Query {
  k?: string;
  /** « replace » : « Remplacer par… » (produit en rupture) ; sinon « Vous aimerez aussi ». */
  mode?: string;
  productId?: string;
  category?: string;
}

/**
 * Recommandations pour le site. Répond toujours 200 : en cas de panne du service,
 * la liste est vide et `unavailable` dit pourquoi (la page s'affiche sans le bloc).
 */
export function recommendationRoutes(
  app: FastifyInstance,
  db: DB,
  auth: AuthService,
  reco: RecoClient,
  images: ImageIndex,
  consents?: ConsentService,
) {
  const withImage = (p: Product): Product => ({ ...p, imageUrl: images.urlFor(p.id) });

  app.get<{ Params: { feature: string }; Querystring: Query }>('/api/recommendations/:feature', async (req, reply) => {
    const feature = req.params.feature as RecoFeature;
    if (!RECO_FEATURES.includes(feature)) {
      return reply.code(400).send({ error: 'invalid_feature', message: `Feature inconnue : ${req.params.feature}` });
    }
    const k = Math.min(Math.max(Number.parseInt(req.query.k ?? '6', 10) || 6, 1), 20);
    // L'identifiant vient de la session, jamais du navigateur. L'équipe de Nook n'est jamais envoyée au service.
    // Sans consentement à la personnalisation, le service ne reçoit pas l'identifiant : suggestions générales seulement.
    const account = auth.accountForToken(req.cookies[SESSION_COOKIE]);
    const villager = account?.role === 'villager';
    const consented = villager && (!consents || consents.allowsAccount(account, 'personalization'));
    const userId = consented ? account!.id : undefined;

    const empty = (unavailable?: string) => ({ feature, fallback: false, items: [], ...(unavailable ? { unavailable } : {}) });
    if (PERSONAL.includes(feature) && !userId) return empty(villager ? 'no_consent' : undefined);
    if (feature === 'similar' && !req.query.productId) return empty('missing_product');

    const params = { user_id: userId, product_id: req.query.productId, category: req.query.category, k };
    let served: RecoFeature = feature;
    let result = await reco.recommend(feature, feature === 'similar' ? { ...params, mode: req.query.mode === 'replace' ? 'replace' : 'similar' } : params);
    if (!result.ok && result.code === 'no_history' && FALLBACK_TO_COLD_START.includes(feature)) {
      served = 'cold_start';
      result = await reco.recommend('cold_start', { user_id: userId, k });
      // cold_start pas encore prêt côté service (ou vide) : un nouveau villageois voit au moins « Populaire sur l'île »,
      // toujours filtré selon ses allergies (user_id envoyé).
      if (!result.ok || result.items.length === 0) {
        served = 'popular';
        result = await reco.recommend('popular', { user_id: userId, k });
      }
    }
    if (!result.ok) {
      if (result.code !== 'no_history') req.log.warn({ feature, code: result.code }, 'recommandations indisponibles');
      return empty(result.code);
    }

    // Prix, stock et visuel viennent de notre catalogue ; un produit inconnu ou en rupture est retiré.
    const items = result.items
      .map((item) => ({ product: getProduct(db, item.product_id), reason: item.reason }))
      .filter((i): i is { product: Product; reason: string } => i.product !== null && i.product.stock > 0)
      .map((i) => ({ product: withImage(i.product), reason: i.reason }));
    return { feature: served, fallback: served !== feature, items };
  });
}
