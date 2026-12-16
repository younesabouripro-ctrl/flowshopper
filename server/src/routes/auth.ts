import type { FastifyInstance, FastifyReply } from 'fastify';
import { type AuthService, AuthError, SESSION_DAYS } from '../services/auth.js';

export const SESSION_COOKIE = 'fs_session';

type Body = { id?: unknown; pin?: unknown; pinConfirm?: unknown } | null;

/** Connexion par identifiant (V-0042) + code PIN à 4 chiffres. */
export function authRoutes(app: FastifyInstance, auth: AuthService, opts: { secureCookie: boolean }) {
  function sendError(reply: FastifyReply, err: unknown) {
    if (err instanceof AuthError) {
      return reply.code(err.status).send({ error: err.code, message: err.message, ...err.extra });
    }
    throw err;
  }

  // Cookie httpOnly : illisible par le JavaScript de la page, envoyé automatiquement au serveur.
  function signIn(reply: FastifyReply, result: { account: unknown; token: string }, extra = {}) {
    reply.setCookie(SESSION_COOKIE, result.token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: opts.secureCookie,
      maxAge: SESSION_DAYS * 86_400,
    });
    return { account: result.account, ...extra };
  }

  app.post('/api/auth/login', async (req, reply) => {
    try {
      const body = req.body as Body;
      return signIn(reply, auth.login(body?.id, body?.pin));
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // Villageois de l'historique, première connexion : il choisit son PIN.
  app.post('/api/auth/choose-pin', async (req, reply) => {
    try {
      const body = req.body as Body;
      return signIn(reply, auth.choosePin(body?.id, body?.pin, body?.pinConfirm));
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // Nouveau villageois : le serveur lui attribue un identifiant.
  app.post('/api/auth/signup', async (req, reply) => {
    try {
      const body = req.body as Body;
      return reply.code(201).send(signIn(reply, auth.signup(body?.pin, body?.pinConfirm), { isNew: true }));
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/api/auth/me', async (req, reply) => {
    const account = auth.accountForToken(req.cookies[SESSION_COOKIE]);
    if (!account) return reply.code(401).send({ error: 'not_signed_in', message: 'Vous n’êtes pas connecté.' });
    return { account };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    auth.endSession(req.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { signedOut: true };
  });
}
