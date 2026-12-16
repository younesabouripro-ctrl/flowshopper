import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService } from '../services/auth.js';
import { PaymentError, type PaymentService } from '../services/payments.js';
import { SignatureError } from '../services/stripe.js';
import { SESSION_COOKIE } from './auth.js';

/** Paiement (PAYMENT.md) : passage à la caisse, état d'un paiement, annulation, et webhook de Stripe. */
export function paymentRoutes(app: FastifyInstance, auth: AuthService, payments: PaymentService) {
  function villager(req: FastifyRequest, reply: FastifyReply) {
    const account = auth.accountForToken(req.cookies[SESSION_COOKIE]);
    if (!account) {
      reply.code(401).send({ error: 'not_signed_in', message: 'Connectez-vous pour payer votre panier.' });
      return null;
    }
    if (account.role !== 'villager') {
      reply.code(403).send({ error: 'villagers_only', message: 'Le paiement est réservé aux villageois.' });
      return null;
    }
    return account;
  }

  async function handle(reply: FastifyReply, action: () => Promise<unknown> | unknown) {
    try {
      return await action();
    } catch (err) {
      if (err instanceof PaymentError) return reply.code(err.status).send({ error: err.code, message: err.message, ...err.extra });
      throw err;
    }
  }

  // Passer à la caisse : { session_id } (onglet, pour order_placed) → { paymentId, url } de la page Stripe.
  app.post('/api/checkout', async (req, reply) => {
    const account = villager(req, reply);
    if (!account) return reply;
    const body = (req.body ?? {}) as { session_id?: unknown };
    return handle(reply, async () => reply.code(201).send(await payments.start(account.id, body.session_id)));
  });

  app.get('/api/checkout/:id', async (req, reply) => {
    const account = villager(req, reply);
    if (!account) return reply;
    return handle(reply, () => payments.get(account.id, (req.params as { id: string }).id));
  });

  app.post('/api/checkout/:id/cancel', async (req, reply) => {
    const account = villager(req, reply);
    if (!account) return reply;
    return handle(reply, () => payments.cancel(account.id, (req.params as { id: string }).id));
  });

  // Webhook : la signature se vérifie sur le corps brut, octet pour octet. Ce sous-ensemble de routes garde donc
  // le JSON non décodé (le reste du site continue de recevoir du JSON décodé).
  app.register(async (scope) => {
    scope.removeContentTypeParser('application/json');
    scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

    scope.post('/api/webhooks/stripe', async (req, reply) => {
      if (!payments.enabled) {
        return reply.code(503).send({ error: 'payment_not_configured', message: 'Paiement non configuré (clés Stripe absentes).' });
      }
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : '');
      const signature = req.headers['stripe-signature'];
      try {
        return await payments.handleWebhook(raw, Array.isArray(signature) ? signature[0] : signature);
      } catch (err) {
        if (err instanceof SignatureError) {
          req.log.warn(`Webhook Stripe refusé : signature invalide (${err.message})`);
          // 400 : rien n'est traité ni enregistré. Stripe réessaiera ; un faux appel est simplement ignoré.
          return reply.code(400).send({ error: 'invalid_signature', message: 'Signature Stripe absente ou invalide.' });
        }
        req.log.error(err);
        throw err; // 500 : Stripe renverra l'événement plus tard (la transaction a été annulée, il sera retraité).
      }
    });
  });
}
