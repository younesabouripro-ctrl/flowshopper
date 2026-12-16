import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AdminService, Period } from '../services/admin.js';
import type { AlertService } from '../services/alerts.js';
import type { Account, AuthService, StaffRole } from '../services/auth.js';
import { SESSION_COOKIE } from './auth.js';

/**
 * Back-office de l'équipe de Nook (PRIVACY.md §4) :
 * - gérant : les 4 vues ;
 * - employé : « Ventes et stock » seulement (aucune donnée sur les villageois).
 * Les villageois n'y apparaissent que sous un pseudonyme.
 */
export const VIEWS_BY_ROLE: Record<StaffRole, string[]> = {
  manager: ['sales', 'villagers', 'flow', 'recommendations'],
  employee: ['sales'],
};

export function adminRoutes(app: FastifyInstance, auth: AuthService, admin: AdminService, alerts?: AlertService) {
  function staff(req: FastifyRequest, reply: FastifyReply, view: string): Account | null {
    const account = auth.accountForToken(req.cookies[SESSION_COOKIE]);
    if (!account) {
      reply.code(401).send({ error: 'not_signed_in', message: 'Connectez-vous avec un compte de l’équipe de Nook.' });
      return null;
    }
    if (account.role !== 'staff') {
      reply.code(403).send({ error: 'staff_only', message: 'Le back-office est réservé à l’équipe de Nook.' });
      return null;
    }
    if (!VIEWS_BY_ROLE[account.staffRole ?? 'manager'].includes(view)) {
      reply.code(403).send({ error: 'role_forbidden', message: 'Votre rôle ne donne pas accès à cette vue.' });
      return null;
    }
    return account;
  }
  const excludeSimulated = (req: FastifyRequest) => (req.query as { simulated?: string }).simulated !== 'include';

  app.get('/api/admin/sales', async (req, reply) => {
    if (!staff(req, reply, 'sales')) return reply;
    const p = (req.query as { period?: string }).period;
    const period: Period = p === '90' || p === 'all' ? p : '30';
    return admin.sales(period);
  });

  app.get('/api/admin/villagers', async (req, reply) => {
    if (!staff(req, reply, 'villagers')) return reply;
    return admin.villagers((req.query as { q?: string }).q ?? '');
  });

  app.get('/api/admin/villagers/:pseudonym', async (req, reply) => {
    if (!staff(req, reply, 'villagers')) return reply;
    const found = admin.villager((req.params as { pseudonym: string }).pseudonym);
    if (!found) return reply.code(404).send({ error: 'unknown_pseudonym', message: 'Aucun villageois avec ce pseudonyme.' });
    return found;
  });

  app.get('/api/admin/flow', async (req, reply) => {
    if (!staff(req, reply, 'flow')) return reply;
    return admin.flow(excludeSimulated(req));
  });

  // Alertes : visibles de tout le personnel (vue « Ventes » commune), filtrées selon le rôle.
  app.get('/api/admin/alerts', async (req, reply) => {
    const account = staff(req, reply, 'sales');
    if (!account) return reply;
    if (!alerts) return { open: [], resolved: [], unread: 0 };
    return alerts.list(account.staffRole ?? 'manager');
  });

  app.post('/api/admin/alerts/:id/ack', async (req, reply) => {
    const account = staff(req, reply, 'sales');
    if (!account) return reply;
    const done = alerts?.acknowledge(Number((req.params as { id: string }).id), account.id, account.staffRole ?? 'manager');
    if (!done) return reply.code(404).send({ error: 'unknown_alert', message: 'Alerte introuvable.' });
    return done;
  });

  app.get('/api/admin/recommendations', async (req, reply) => {
    if (!staff(req, reply, 'recommendations')) return reply;
    return admin.recoUsage(excludeSimulated(req));
  });
}
