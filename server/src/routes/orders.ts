import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from '../db/database.js';
import { getOrder, listOrders } from '../db/orders.js';
import type { AuthService } from '../services/auth.js';
import { SESSION_COOKIE } from './auth.js';

const clampInt = (value: unknown, fallback: number, min: number, max: number) => {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isNaN(n) ? fallback : Math.min(max, Math.max(min, n));
};

/** Historique de commandes du villageois connecté. Un villageois ne voit jamais les commandes d'un autre. */
export function orderRoutes(app: FastifyInstance, db: DB, auth: AuthService) {
  function requireAccount(req: FastifyRequest, reply: FastifyReply) {
    const account = auth.accountForToken(req.cookies[SESSION_COOKIE]);
    if (!account) {
      reply.code(401).send({ error: 'not_signed_in', message: 'Connectez-vous pour voir vos commandes.' });
      return null;
    }
    return account;
  }

  app.get('/api/me/orders', async (req, reply) => {
    const account = requireAccount(req, reply);
    if (!account) return reply;
    const q = req.query as Record<string, string | undefined>;
    return listOrders(db, account.id, clampInt(q.limit, 20, 1, 100), clampInt(q.offset, 0, 0, 100_000));
  });

  app.get('/api/me/orders/:id', async (req, reply) => {
    const account = requireAccount(req, reply);
    if (!account) return reply;
    const { id } = req.params as { id: string };
    const order = getOrder(db, account.id, id);
    if (!order) return reply.code(404).send({ error: 'order_not_found', message: 'Commande introuvable.' });
    return order;
  });
}
