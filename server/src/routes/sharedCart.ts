import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService } from '../services/auth.js';
import { SharedCartError, type SharedCartService } from '../services/sharedCart.js';
import { SESSION_COOKIE } from './auth.js';

/** Panier partagé (bonus) : ouvrir, rejoindre avec un code, quitter (ou arrêter le partage pour le créateur). */
export function sharedCartRoutes(app: FastifyInstance, auth: AuthService, shared: SharedCartService) {
  function villager(req: FastifyRequest, reply: FastifyReply) {
    const account = auth.accountForToken(req.cookies[SESSION_COOKIE]);
    if (!account) {
      reply.code(401).send({ error: 'not_signed_in', message: 'Connectez-vous pour partager un panier.' });
      return null;
    }
    if (account.role !== 'villager') {
      reply.code(403).send({ error: 'villagers_only', message: 'Le panier partagé est réservé aux villageois.' });
      return null;
    }
    return account;
  }

  function handle(reply: FastifyReply, action: () => unknown) {
    try {
      return { shared: action() };
    } catch (err) {
      if (err instanceof SharedCartError) return reply.code(err.status).send({ error: err.code, message: err.message });
      throw err;
    }
  }

  app.get('/api/shared-cart', async (req, reply) => {
    const account = villager(req, reply);
    return account ? { shared: shared.info(account.id) } : reply;
  });

  app.post('/api/shared-cart', async (req, reply) => {
    const account = villager(req, reply);
    return account ? handle(reply, () => shared.create(account.id)) : reply;
  });

  app.post('/api/shared-cart/join', async (req, reply) => {
    const account = villager(req, reply);
    return account ? handle(reply, () => shared.join(account.id, (req.body as { code?: unknown } | undefined)?.code)) : reply;
  });

  app.post('/api/shared-cart/leave', async (req, reply) => {
    const account = villager(req, reply);
    return account ? handle(reply, () => shared.leave(account.id)) : reply;
  });
}
