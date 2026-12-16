import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../services/auth.js';
import type { ConsentService } from '../services/consents.js';
import type { EventForwarder } from '../services/forwarder.js';
import { EraseError, type MyDataService } from '../services/mydata.js';
import type { PreferencesService } from '../services/preferences.js';
import { SESSION_COOKIE } from './auth.js';

/** « Mes données » : ce que le site garde sur le villageois connecté, et l'effacement de son compte. */
export function myDataRoutes(
  app: FastifyInstance,
  auth: AuthService,
  data: MyDataService,
  prefs: PreferencesService,
  consents: ConsentService,
  forwarder?: EventForwarder,
) {
  const villager = (cookie: string | undefined) => {
    const account = auth.accountForToken(cookie);
    return account?.role === 'villager' ? account : null;
  };

  app.get('/api/me/data', async (req, reply) => {
    const account = villager(req.cookies[SESSION_COOKIE]);
    if (!account) return reply.code(401).send({ error: 'not_signed_in', message: 'Connectez-vous en tant que villageois.' });
    return { ...data.summary(account.id), preferences: prefs.get(account.id), consents: consents.current(account.id) };
  });

  app.delete('/api/me', async (req, reply) => {
    const account = villager(req.cookies[SESSION_COOKIE]);
    if (!account) return reply.code(401).send({ error: 'not_signed_in', message: 'Connectez-vous en tant que villageois.' });
    try {
      const erased = data.erase(account.id, (req.body as { confirm?: unknown } | undefined)?.confirm);
      // Le service est prévenu tout de suite si possible (800 ms au plus), sinon par l'envoi automatique.
      const serviceDone = forwarder ? await forwarder.syncErasures(account.id, 800) : false;
      reply.clearCookie(SESSION_COOKIE, { path: '/' });
      return { erased: true, ordersKept: erased.orders, eventsDeleted: erased.events, serviceDone };
    } catch (err) {
      if (err instanceof EraseError) return reply.code(400).send({ error: 'confirmation_required', message: err.message });
      throw err;
    }
  });
}
