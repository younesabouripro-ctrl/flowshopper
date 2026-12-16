import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../services/auth.js';
import type { LiveHub } from '../services/live.js';
import type { EventForwarder } from '../services/forwarder.js';
import { PreferencesError, type PreferencesService } from '../services/preferences.js';
import { SESSION_COOKIE } from './auth.js';

/**
 * Profil du villageois connecté : GET pour lire (avec les choix possibles), PUT pour remplacer.
 * Après un PUT, le site essaie tout de suite de prévenir le service (800 ms au plus) ;
 * sinon l'envoi automatique s'en charge plus tard. Le villageois n'attend jamais le service.
 */
/** Toutes les suggestions dépendent des préférences déclarées (allergies filtrées partout). */
const ALL_FEATURES = ['popular', 'usual', 'buy_again', 'similar', 'picked_for_you', 'cold_start'];

export function preferenceRoutes(
  app: FastifyInstance,
  auth: AuthService,
  prefs: PreferencesService,
  forwarder?: EventForwarder,
  live?: LiveHub,
) {
  const villager = (cookie: string | undefined) => {
    const account = auth.accountForToken(cookie);
    return account?.role === 'villager' ? account : null;
  };

  app.get('/api/me/preferences', async (req, reply) => {
    const account = villager(req.cookies[SESSION_COOKIE]);
    if (!account) return reply.code(401).send({ error: 'not_signed_in', message: 'Connectez-vous en tant que villageois.' });
    return { ...prefs.get(account.id), options: prefs.options() };
  });

  app.put('/api/me/preferences', async (req, reply) => {
    const account = villager(req.cookies[SESSION_COOKIE]);
    if (!account) return reply.code(401).send({ error: 'not_signed_in', message: 'Connectez-vous en tant que villageois.' });
    try {
      const saved = prefs.set(account.id, req.body);
      const synced = forwarder ? await forwarder.syncPreferences(account.id, 800) : false;
      // Ses autres onglets ouverts rechargent leurs suggestions (temps réel)
      live?.stale(account.id, ALL_FEATURES);
      return { ...saved, synced };
    } catch (err) {
      if (err instanceof PreferencesError) return reply.code(400).send({ error: 'invalid_preferences', message: err.message });
      throw err;
    }
  });
}
