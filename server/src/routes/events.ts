import type { FastifyInstance } from 'fastify';
import type { DB } from '../db/database.js';
import type { LiveHub } from '../services/live.js';
import type { AuthService } from '../services/auth.js';
import type { ConsentService } from '../services/consents.js';
import { eventStats, storeBatch } from '../services/events.js';
import { SESSION_COOKIE } from './auth.js';

/** Réception des événements envoyés par le site, par lots. */
export function eventRoutes(app: FastifyInstance, db: DB, consents?: ConsentService, auth?: AuthService, live?: LiveHub) {
  // navigator.sendBeacon peut envoyer du text/plain : on l'accepte comme du JSON.
  app.addContentTypeParser('text/plain', { parseAs: 'string' }, (_req, body, done) => {
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(null, { __invalid_json: true });
    }
  });

  // Répond toujours vite, même si une partie du lot est rejetée.
  // Un événement d'un compte sans le consentement correspondant est refusé (le navigateur ne devrait pas l'envoyer).
  const allows = consents ? (userId: string, purpose: Parameters<ConsentService['allows']>[1]) => consents.allows(userId, purpose) : undefined;
  // L'identifiant vient de la session quand il y en a une (cookie, envoyé aussi par sendBeacon), pas du navigateur.
  app.post('/api/events', async (req, reply) => {
    const session = auth?.accountForToken(req.cookies[SESSION_COOKIE]) ?? null;
    const result = storeBatch(db, req.body, new Date(), allows, session?.id ?? null, session?.simulated ?? null);
    // Le back-office ouvert se rafraîchit (messages regroupés, voir live.ts)
    if (result.accepted > 0 || result.rejected.length > 0) live?.backoffice('flow', 'recommendations', 'villagers');
    return reply.code(202).send(result);
  });

  // Contrôle pour le développement ; deviendra la vue « Flux de données » du back-office (avec rôles).
  app.get('/api/events/stats', async () => eventStats(db));
}
