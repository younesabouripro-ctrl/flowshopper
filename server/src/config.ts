import { config as loadEnv } from 'dotenv';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Racine du dépôt : les chemins relatifs du .env sont résolus depuis là,
// quel que soit le dossier d'où la commande est lancée.
export const ROOT_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..');

loadEnv({ path: resolve(ROOT_DIR, '.env') });

const fromRoot = (p: string) => resolve(ROOT_DIR, p);

export const config = {
  port: Number(process.env.PORT ?? 3001),
  databasePath: fromRoot(process.env.DATABASE_PATH ?? './server/flowshopper.db'),
  catalogCsv: fromRoot(process.env.CATALOG_CSV ?? './data/flowshopper_catalog.csv'),
  usersCsv: fromRoot(process.env.USERS_CSV ?? './data/flowshopper_users.csv'),
  ordersCsv: fromRoot(process.env.ORDERS_CSV ?? './data/flowshopper_orders.csv'),
  // Photos facultatives des produits : <id>.jpg / .jpeg / .png / .webp (ex. FS-0001.jpg)
  imagesDir: fromRoot(process.env.PRODUCT_IMAGES_DIR ?? './data/images'),

  // Service de recommandation de l'équipe AI (ou son mock : npm run mock:reco). Vide = désactivé.
  // Simulateur de trafic (npm run simulate) : clé partagée avec le site, en développement seulement ; vide = désactivé
  simulatorKey: process.env.SIMULATOR_KEY ?? '',
  reco: {
    url: (process.env.RECO_API_URL ?? 'http://localhost:8000').replace(/\/+$/, ''),
    // Au-delà, la page s'affiche sans le bloc (CONTRACT.md §5)
    timeoutMs: Number(process.env.RECO_TIMEOUT_MS ?? 800),
    // Envoi des événements au service, par lots (CONTRACT.md §4)
    eventsIntervalMs: Number(process.env.RECO_EVENTS_INTERVAL_MS ?? 5000),
  },

  // Paiement Stripe, mode test uniquement (PAYMENT.md). Clés dans .env, jamais dans git ; vides = paiement désactivé.
  payment: {
    secretKey: process.env.STRIPE_SECRET_KEY ?? '',
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
    // Adresse du site vue par le navigateur, pour revenir de la page Stripe
    siteUrl: process.env.SITE_URL ?? 'http://localhost:5173',
    // Tests e2e seulement : faux Stripe local (la CI n'a ni clé ni accès à Stripe). Vide = vrai Stripe.
    apiBase: process.env.STRIPE_API_BASE ?? '',
  },

  auth: {
    // Comptes de l'équipe de Nook : « identifiant:PIN[:rôle] » séparés par des virgules (ex. S-0001:4826,S-0002:1357:employe).
    // Rôle : gerant (par défaut, tout le back-office) ou employe (« Ventes et stock » seulement).
    staffAccounts: (process.env.STAFF_ACCOUNTS ?? 'S-0001:4826')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const [id, pin, role] = entry.split(':');
        const staffRole = (role ?? '').trim().toLowerCase().startsWith('employ') ? ('employee' as const) : ('manager' as const);
        return { id: (id ?? '').trim().toUpperCase(), pin: (pin ?? '').trim(), staffRole };
      }),
    // true uniquement derrière HTTPS
    secureCookie: process.env.COOKIE_SECURE === 'true',
  },
};
