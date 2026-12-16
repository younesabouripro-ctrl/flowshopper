import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../services/auth.js';
import type { LiveHub } from '../services/live.js';
import { SESSION_COOKIE } from './auth.js';

/**
 * GET /ws : connexion temps réel. Le compte est lu dans le cookie de session, envoyé avec la demande de connexion :
 * un villageois ne reçoit que ses propres messages, et seule l'équipe de Nook reçoit ceux du back-office.
 */
export function liveRoutes(app: FastifyInstance, auth: AuthService, hub: LiveHub) {
  app.get('/ws', { websocket: true }, (socket, req) => {
    const account = auth.accountForToken(req.cookies[SESSION_COOKIE]);
    const remove = hub.add(socket, account);
    // Un message toutes les 25 s garde la connexion ouverte à travers les proxys qui coupent les connexions muettes.
    const ping = setInterval(() => {
      if (socket.readyState === 1) socket.ping();
    }, 25_000);
    // Un onglet fermé brutalement coupe la connexion (ECONNRESET) : c'est normal, on la retire sans erreur.
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      clearInterval(ping);
      remove();
    });
    socket.send(JSON.stringify({ type: 'hello', data: { account: account ? { id: account.id, role: account.role } : null } }));
  });
}
