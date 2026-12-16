import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService } from '../services/auth.js';
import { BudgetError, type BudgetService } from '../services/budget.js';
import { CartError } from '../services/cart.js';
import type { ConsentService } from '../services/consents.js';
import type { SharedCartService } from '../services/sharedCart.js';
import { SESSION_COOKIE } from './auth.js';

/** Aide au budget (bonus) : budget du villageois, propositions moins chères, remplacement d'une ligne du panier. */
export function budgetRoutes(app: FastifyInstance, auth: AuthService, budget: BudgetService, consents?: ConsentService, shared?: SharedCartService) {
  function villager(req: FastifyRequest, reply: FastifyReply) {
    const account = auth.accountForToken(req.cookies[SESSION_COOKIE]);
    if (!account) {
      reply.code(401).send({ error: 'not_signed_in', message: 'Connectez-vous pour utiliser l’aide au budget.' });
      return null;
    }
    if (account.role !== 'villager') {
      reply.code(403).send({ error: 'villagers_only', message: 'L’aide au budget est réservée aux villageois.' });
      return null;
    }
    return account;
  }

  async function handle(reply: FastifyReply, action: () => unknown) {
    try {
      return await action();
    } catch (err) {
      if (err instanceof BudgetError || err instanceof CartError) {
        return reply.code(err.status).send({ error: err.code, message: err.message, ...('extra' in err ? (err.extra as object) : {}) });
      }
      throw err;
    }
  }

  app.get('/api/me/budget', async (req, reply) => {
    const account = villager(req, reply);
    return account ? { budgetBells: budget.get(account.id) } : reply;
  });

  // { budgetBells: 1500 } fixe le budget ; { budgetBells: null } le retire.
  app.put('/api/me/budget', async (req, reply) => {
    const account = villager(req, reply);
    if (!account) return reply;
    const raw = (req.body as { budgetBells?: unknown } | undefined)?.budgetBells;
    return handle(reply, () => ({ budgetBells: budget.set(account.id, raw === undefined ? NaN : raw) }));
  });

  // Propositions moins chères. Le service de recommandation reçoit l'identifiant seulement avec le consentement
  // à la personnalisation ; il ne reçoit jamais le budget.
  app.get('/api/cart/savings', async (req, reply) => {
    const account = villager(req, reply);
    if (!account) return reply;
    const userId = !consents || consents.allowsAccount(account, 'personalization') ? account.id : undefined;
    return budget.savings(account.id, userId);
  });

  // Remplacer une ligne : { from, to } — même quantité, en une seule fois.
  app.post('/api/cart/replace', async (req, reply) => {
    const account = villager(req, reply);
    if (!account) return reply;
    const body = (req.body ?? {}) as { from?: unknown; to?: unknown };
    return handle(reply, () => {
      const result = budget.replace(account.id, body.from, body.to);
      shared?.notify(shared.ownerOf(account.id), account.id, 'items');
      return result;
    });
  });
}
