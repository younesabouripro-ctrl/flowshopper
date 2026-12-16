import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService } from '../services/auth.js';
import { CartError, type CartService } from '../services/cart.js';
import type { SharedCartService } from '../services/sharedCart.js';
import { SESSION_COOKIE } from './auth.js';

/** Panier du villageois connecté (ou le panier partagé qu'il a rejoint). L'équipe de Nook n'a pas de panier. */
export function cartRoutes(app: FastifyInstance, auth: AuthService, cart: CartService, shared?: SharedCartService) {
  function villager(req: FastifyRequest, reply: FastifyReply) {
    const account = auth.accountForToken(req.cookies[SESSION_COOKIE]);
    if (!account) {
      reply.code(401).send({ error: 'not_signed_in', message: 'Connectez-vous pour utiliser le panier.' });
      return null;
    }
    if (account.role !== 'villager') {
      reply.code(403).send({ error: 'villagers_only', message: 'Le panier est réservé aux villageois.' });
      return null;
    }
    return account;
  }

  /** Modification réussie : les autres membres d'un panier partagé la voient en direct. */
  function handle(reply: FastifyReply, action: () => unknown, actorId?: string) {
    try {
      const result = action();
      if (actorId && shared) shared.notify(shared.ownerOf(actorId), actorId, 'items');
      return result;
    } catch (err) {
      if (err instanceof CartError) {
        return reply.code(err.status).send({ error: err.code, message: err.message, ...err.extra });
      }
      throw err;
    }
  }

  app.get('/api/cart', async (req, reply) => {
    const account = villager(req, reply);
    return account ? cart.read(account.id) : reply;
  });

  // Ajouter : { productId, quantity? } — s'ajoute à la quantité déjà présente.
  app.post('/api/cart/items', async (req, reply) => {
    const account = villager(req, reply);
    if (!account) return reply;
    const body = (req.body ?? {}) as { productId?: unknown; quantity?: unknown };
    return handle(reply, () => cart.add(account.id, body.productId, body.quantity ?? 1), account.id);
  });

  // Ajouter plusieurs produits : { items: [{ productId, quantity? }] } — rend le panier, les ajoutés et les sautés.
  app.post('/api/cart/items/batch', async (req, reply) => {
    const account = villager(req, reply);
    if (!account) return reply;
    return handle(reply, () => cart.addMany(account.id, (req.body as { items?: unknown })?.items), account.id);
  });

  // Changer la quantité : { quantity } — 0 retire le produit.
  app.put('/api/cart/items/:productId', async (req, reply) => {
    const account = villager(req, reply);
    if (!account) return reply;
    const { productId } = req.params as { productId: string };
    return handle(reply, () => cart.setQuantity(account.id, productId, (req.body as { quantity?: unknown })?.quantity), account.id);
  });

  app.delete('/api/cart/items/:productId', async (req, reply) => {
    const account = villager(req, reply);
    if (!account) return reply;
    const { productId } = req.params as { productId: string };
    return handle(reply, () => cart.setQuantity(account.id, productId, 0), account.id);
  });

  app.delete('/api/cart', async (req, reply) => {
    const account = villager(req, reply);
    return account ? handle(reply, () => cart.clear(account.id), account.id) : reply;
  });
}
