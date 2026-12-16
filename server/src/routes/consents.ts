import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../services/auth.js';
import { ConsentError, CONSENT_VERSION, type ConsentService } from '../services/consents.js';
import type { LiveHub } from '../services/live.js';
import type { EventForwarder } from '../services/forwarder.js';
import { SESSION_COOKIE } from './auth.js';

/**
 * Consentements du compte connecté. Un visiteur garde son choix dans son navigateur ;
 * à la connexion, le site l'envoie ici s'il n'y en a pas encore pour le compte.
 */
export function consentRoutes(
  app: FastifyInstance,
  auth: AuthService,
  consents: ConsentService,
  forwarder?: EventForwarder,
  live?: LiveHub,
) {
  app.get('/api/me/consents', async (req, reply) => {
    const account = auth.accountForToken(req.cookies[SESSION_COOKIE]);
    if (!account) return reply.code(401).send({ error: 'not_signed_in', message: 'Connectez-vous pour voir vos choix.' });
    const current = consents.current(account.id);
    return current ? { decided: true, ...current } : { decided: false, version: CONSENT_VERSION };
  });

  app.put('/api/me/consents', async (req, reply) => {
    const account = auth.accountForToken(req.cookies[SESSION_COOKIE]);
    if (!account) return reply.code(401).send({ error: 'not_signed_in', message: 'Connectez-vous pour enregistrer vos choix.' });
    try {
      const saved = consents.set(account.id, req.body);
      // Personnalisation acceptée : les préférences déclarées en attente partent tout de suite si possible.
      if (saved.personalization && account.role === 'villager' && forwarder) await forwarder.syncPreferences(account.id, 800);
      if (account.role === 'villager') live?.stale(account.id, ['popular', 'usual', 'buy_again', 'similar', 'picked_for_you', 'cold_start']);
      return { decided: true, ...saved };
    } catch (err) {
      if (err instanceof ConsentError) return reply.code(400).send({ error: 'invalid_consents', message: err.message });
      throw err;
    }
  });
}
