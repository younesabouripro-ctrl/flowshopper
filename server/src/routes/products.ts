import { createReadStream } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type { DB } from '../db/database.js';
import { getProduct, listCategories, searchProductIds, searchProducts } from '../db/products.js';
import type { AuthService } from '../services/auth.js';
import type { ConsentService } from '../services/consents.js';
import type { ImageIndex } from '../services/images.js';
import type { RecoClient } from '../services/reco.js';
import { SESSION_COOKIE } from './auth.js';
import type { Product } from '../types.js';

const clampInt = (value: unknown, fallback: number, min: number, max: number) => {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

/**
 * Catalogue : liste, recherche, produit, catégories, photos.
 * Pour un villageois connecté qui accepte la personnalisation, une recherche est réordonnée par le service de recommandation
 * (CONTRACT.md §5) ; s'il ne répond pas à temps, l'ordre habituel est gardé.
 */
export function productRoutes(
  app: FastifyInstance,
  db: DB,
  images: ImageIndex,
  auth?: AuthService,
  reco?: RecoClient,
  consents?: ConsentService,
) {
  const withImage = (p: Product): Product => ({ ...p, imageUrl: images.urlFor(p.id) });

  app.get('/api/categories', async () => listCategories(db));

  app.get('/api/products', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const filters = { q: q.q?.trim() || undefined, category: q.category || undefined, subcategory: q.subcategory || undefined };
    const limit = clampInt(q.limit, 24, 1, 100);
    const offset = clampInt(q.offset, 0, 0, 100_000);

    const account = auth?.accountForToken(req.cookies[SESSION_COOKIE]);
    const personalized = account?.role === 'villager' && (!consents || consents.allowsAccount(account, 'personalization'));
    if (filters.q && reco?.enabled && account && personalized) {
      const ids = searchProductIds(db, filters);
      const reranked = await reco.rerank(account.id, ids);
      if (reranked) {
        // Les produits en stock d'abord (dans l'ordre du service), puis les ruptures : le premier proposé doit pouvoir s'acheter.
        const stock = new Map(
          (db.prepare('SELECT id, stock FROM products WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids)) as {
            id: string;
            stock: number;
          }[]).map((r) => [r.id, r.stock]),
        );
        const order = [...reranked.filter((id) => (stock.get(id) ?? 0) > 0), ...reranked.filter((id) => (stock.get(id) ?? 0) <= 0)];
        const items = order
          .slice(offset, offset + limit)
          .map((id) => getProduct(db, id))
          .filter((p): p is Product => p !== null);
        return { total: ids.length, items: items.map(withImage), reranked: true };
      }
    }
    const page = searchProducts(db, { ...filters, limit, offset });
    return { ...page, items: page.items.map(withImage), reranked: false };
  });

  app.get('/api/products/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const product = getProduct(db, id);
    if (!product) {
      return reply.code(404).send({ error: 'product_not_found', message: `Aucun produit avec l'identifiant ${id}` });
    }
    return withImage(product);
  });

  // Photos : seuls les fichiers présents dans l'index sont servis (pas d'accès au reste du disque).
  app.get('/api/images/:file', async (req, reply) => {
    const { file } = req.params as { file: string };
    const found = images.resolve(file);
    if (!found) return reply.code(404).send({ error: 'image_not_found', message: 'Photo introuvable' });
    return reply.type(found.mime).header('Cache-Control', 'public, max-age=86400').send(createReadStream(found.path));
  });
}
