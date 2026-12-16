import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../services/auth.js';

/**
 * Sessions du simulateur de trafic (SIMULATOR.md). La route n'existe que si SIMULATOR_KEY est défini
 * (en développement), et demande cette clé : personne d'autre ne peut se faire passer pour un villageois.
 */
export function simulatorRoutes(app: FastifyInstance, auth: AuthService, key: string) {
  if (!key) return;
  const expected = Buffer.from(key);
  const keyOk = (given: unknown) =>
    typeof given === 'string' && given.length === key.length && timingSafeEqual(Buffer.from(given), expected);

  app.post('/api/simulator/session', async (req, reply) => {
    if (!keyOk(req.headers['x-simulator-key'])) return reply.code(403).send({ error: 'forbidden', message: 'Clé du simulateur invalide.' });
    const b = (req.body ?? {}) as { villagerId?: unknown; personalization?: unknown; analytics?: unknown };
    if (typeof b.villagerId !== 'string' || typeof b.personalization !== 'boolean' || typeof b.analytics !== 'boolean') {
      return reply.code(400).send({ error: 'invalid_body', message: 'villagerId, personalization et analytics sont obligatoires.' });
    }
    const token = auth.simulatedSession(b.villagerId, { personalization: b.personalization, analytics: b.analytics });
    if (!token) return reply.code(404).send({ error: 'unknown_villager', message: `Aucun villageois ${b.villagerId}.` });
    return { token };
  });
}
