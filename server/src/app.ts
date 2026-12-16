import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import type { DB } from './db/database.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { cartRoutes } from './routes/cart.js';
import { liveRoutes } from './routes/live.js';
import { consentRoutes } from './routes/consents.js';
import { myDataRoutes } from './routes/mydata.js';
import { eventRoutes } from './routes/events.js';
import { orderRoutes } from './routes/orders.js';
import { productRoutes } from './routes/products.js';
import { preferenceRoutes } from './routes/preferences.js';
import { recommendationRoutes } from './routes/recommendations.js';
import { simulatorRoutes } from './routes/simulator.js';
import { paymentRoutes } from './routes/payments.js';
import { budgetRoutes } from './routes/budget.js';
import { createBudgetService } from './services/budget.js';
import { createSharedCartService } from './services/sharedCart.js';
import { sharedCartRoutes } from './routes/sharedCart.js';
import { createAdminService } from './services/admin.js';
import { type AuthService, createAuthService } from './services/auth.js';
import { createCartService } from './services/cart.js';
import { createConsentService } from './services/consents.js';
import { createImageIndex, type ImageIndex } from './services/images.js';
import { createLiveHub, type LiveHub } from './services/live.js';
import { createMyDataService } from './services/mydata.js';
import { createPaymentService } from './services/payments.js';
import { createAlertService, type AlertService } from './services/alerts.js';
import type { PaymentProvider } from './services/stripe.js';
import { createPseudonymizer } from './services/pseudonyms.js';
import type { EventForwarder } from './services/forwarder.js';
import { createPreferencesService } from './services/preferences.js';
import { createRecoClient, type RecoClient } from './services/reco.js';

export interface AppOptions {
  logger?: boolean;
  images?: ImageIndex;
  auth?: AuthService;
  secureCookie?: boolean;
  /** Service de recommandation ; désactivé par défaut (les tests fournissent le leur). */
  reco?: RecoClient;
  /** Envoi au service (événements, préférences) ; absent dans la plupart des tests. */
  forwarder?: EventForwarder;
  /** Clé du simulateur de trafic ; vide = route du simulateur désactivée. */
  simulatorKey?: string;
  /** Temps réel (WebSocket) ; un nouveau par défaut. */
  live?: LiveHub;
  /** Alertes du back-office ; une nouvelle par défaut (sans minuterie). */
  alerts?: AlertService;
  /** Paiement : prestataire (Stripe en mode test, ou un faux dans les tests) ; absent = paiement désactivé. */
  payment?: { provider: PaymentProvider | null; siteUrl?: string; onOrderConfirmed?: () => void };
}

/** Construit l'application sans la démarrer : les tests l'utilisent directement. */
export function buildApp(db: DB, opts: AppOptions = {}) {
  const app = Fastify({ logger: opts.logger ?? false });
  const images = opts.images ?? createImageIndex('');
  const auth = opts.auth ?? createAuthService(db);
  const reco = opts.reco ?? createRecoClient({ baseUrl: '', timeoutMs: 800 });
  const consents = createConsentService(db);
  const live = opts.live ?? createLiveHub();
  const alerts = opts.alerts ?? createAlertService(db, { live });
  app.decorate('live', live);
  app.addHook('onClose', async () => live.close());

  app.register(cookie);
  app.register(websocket);
  app.after(() => {
    app.get('/api/health', async () => ({ status: 'ok' }));
    productRoutes(app, db, images, auth, reco, consents);
    eventRoutes(app, db, consents, auth, live);
    liveRoutes(app, auth, live);
    authRoutes(app, auth, { secureCookie: opts.secureCookie ?? false });
    orderRoutes(app, db, auth);
    const shared = createSharedCartService(db, { live });
    const cart = createCartService(db, undefined, shared.ownerOf);
    cartRoutes(app, auth, cart, shared);
    sharedCartRoutes(app, auth, shared);
    budgetRoutes(app, auth, createBudgetService(db, cart, reco), consents, shared);
    recommendationRoutes(app, db, auth, reco, images, consents);
    const prefs = createPreferencesService(db);
    preferenceRoutes(app, auth, prefs, opts.forwarder, live);
    consentRoutes(app, auth, consents, opts.forwarder, live);
    myDataRoutes(app, auth, createMyDataService(db, undefined, shared.forget), prefs, consents, opts.forwarder);
    adminRoutes(app, auth, createAdminService(db, createPseudonymizer(db)), alerts);
    simulatorRoutes(app, auth, opts.simulatorKey ?? '');
    const payments = createPaymentService(db, {
      provider: opts.payment?.provider ?? null,
      siteUrl: opts.payment?.siteUrl ?? 'http://localhost:5173',
      live,
      alerts,
      onCartChanged: (owner) => shared.notify(owner, owner, 'paid'),
      onOrderConfirmed: opts.payment?.onOrderConfirmed,
      log: (message) => app.log.warn(message),
    });
    paymentRoutes(app, auth, payments);
  });

  return app;
}

declare module 'fastify' {
  interface FastifyInstance {
    /** Temps réel : messages poussés aux navigateurs (CONTRACT.md §7). */
    live: LiveHub;
  }
}
