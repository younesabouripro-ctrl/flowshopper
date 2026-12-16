import { buildApp } from './app.js';
import { config } from './config.js';
import { openDb } from './db/database.js';
import { ensureOrdersImported, seedIfEmpty } from './db/seed.js';
import { createAuthService } from './services/auth.js';
import { createImageIndex } from './services/images.js';
import { createEventForwarder } from './services/forwarder.js';
import { createLiveHub } from './services/live.js';
import { createAlertService } from './services/alerts.js';
import { createRecoClient } from './services/reco.js';
import { createStripeProvider, isLiveKey, type PaymentProvider } from './services/stripe.js';

const db = openDb(config.databasePath);
const seeded = seedIfEmpty(db);
if (seeded) console.log(`Base initialisée : ${seeded.products} produits, ${seeded.villagers} villageois`);

const importedOrders = ensureOrdersImported(db);
if (importedOrders) console.log(`Historique importé : ${importedOrders} commandes`);

const auth = createAuthService(db);
// Chaque villageois de l'historique a un compte, même pour une base créée avant la connexion.
console.log(`${auth.ensureVillagerAccounts()} comptes villageois prêts (PIN choisi à la première connexion)`);
console.log(`${auth.ensureStaffAccounts(config.auth.staffAccounts)} compte(s) de l'équipe de Nook (STAFF_ACCOUNTS)`);

const images = createImageIndex(config.imagesDir);
console.log(`${images.count()} photo(s) de produits trouvée(s) dans ${config.imagesDir}`);

const reco = createRecoClient({ baseUrl: config.reco.url, timeoutMs: config.reco.timeoutMs });
console.log(reco.enabled ? `Recommandations : ${config.reco.url} (attente max ${config.reco.timeoutMs} ms)` : 'Recommandations désactivées (RECO_API_URL vide)');

// Les événements partent au service en arrière-plan, par lots ; une panne ne perd rien et ne ralentit pas la boutique.
// Temps réel : le back-office ouvert se rafraîchit quand des événements partent ou qu'une rupture est signalée.
const live = createLiveHub();
// Alertes du back-office : service injoignable, événements refusés (ici), ruptures et paiements (dans le paiement).
const alerts = createAlertService(db, { live });
const forwarder = createEventForwarder(db, {
  baseUrl: config.reco.url,
  intervalMs: config.reco.eventsIntervalMs,
  log: (message) => console.warn(message),
  onChange: (views) => live.backoffice(...views),
  onHealth: (result) => alerts.recoHealth(result),
  onRejected: (count, reason) => alerts.eventsRejected(count, reason),
});

// Paiement : Stripe en mode test seulement. Une clé de production est refusée.
const { secretKey, webhookSecret, siteUrl, apiBase } = config.payment;
let provider: PaymentProvider | null = null;
if (isLiveKey(secretKey)) {
  console.error('Paiement désactivé : STRIPE_SECRET_KEY est une clé de production (sk_live_…). Seul le mode test est autorisé.');
} else if (!secretKey || !webhookSecret) {
  console.log('Paiement désactivé : STRIPE_SECRET_KEY et STRIPE_WEBHOOK_SECRET sont à remplir dans .env (README, section 4).');
} else {
  provider = createStripeProvider({ secretKey, webhookSecret, apiBase: apiBase || undefined });
  console.log(`Paiement Stripe (mode test) : webhooks attendus sur /api/webhooks/stripe${apiBase ? ` — faux Stripe local ${apiBase}` : ''}`);
}

const app = buildApp(db, {
  logger: true,
  images,
  auth,
  reco,
  forwarder,
  secureCookie: config.auth.secureCookie,
  simulatorKey: config.simulatorKey,
  live,
  alerts,
  payment: {
    provider,
    siteUrl,
    // Commande confirmée : order_placed et les ruptures partent tout de suite au service, sans attendre le prochain tour.
    onOrderConfirmed: () => void forwarder.syncStock().then(() => forwarder.flushOnce()),
  },
});
forwarder.start();
alerts.start();


app.listen({ port: config.port, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});

const shutdown = async () => {
  forwarder.stop();
  alerts.stop();
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
