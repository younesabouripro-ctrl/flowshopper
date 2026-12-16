import { defineConfig, devices } from '@playwright/test';

const API_PORT = 3101;
const WEB_PORT = 5174;
// Site construit (vite preview) pour le mode hors ligne (e2e/offline.spec.ts).
export const PREVIEW_PORT = 5176;
// Mock du service de recommandation (mocks/reco-api, Zied) : les tests changent son scénario pour simuler des pannes.
export const RECO_MOCK_PORT = 8011;
// Faux Stripe (mocks/stripe-test) : la CI n'a ni clé ni accès à Stripe. Webhooks signés avec cette clé de test.
const FAKE_STRIPE_PORT = 12111;
const FAKE_WEBHOOK_SECRET = 'whsec_e2e_faux_stripe';

// En local, on peut réutiliser un Chrome déjà installé : PW_CHROMIUM_PATH=/chemin/vers/chrome
const launchOptions = process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {};

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    // Par défaut, le visiteur a déjà tout accepté (bandeau RGPD) ; e2e/consent.spec.ts part d'un navigateur vierge.
    storageState: {
      cookies: [],
      origins: [WEB_PORT, PREVIEW_PORT].map((port) => ({
        origin: `http://localhost:${port}`,
        localStorage: [
          { name: 'flowshopper.consent', value: JSON.stringify({ personalization: true, analytics: true, version: '2026-12-02' }) },
        ],
      })),
    },
    trace: 'retain-on-failure',
    launchOptions,
  },
  projects: [
    { name: 'ordinateur', use: { ...devices['Desktop Chrome'] } },
    { name: 'smartphone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'node mocks/reco-api/server.mjs',
      url: `http://localhost:${RECO_MOCK_PORT}/health`,
      env: { RECO_MOCK_PORT: String(RECO_MOCK_PORT), RECO_MOCK_SCENARIO: 'normal' },
      reuseExistingServer: false,
    },
    {
      command: 'node mocks/stripe-test/server.mjs',
      url: `http://localhost:${FAKE_STRIPE_PORT}/health`,
      env: {
        FAKE_STRIPE_PORT: String(FAKE_STRIPE_PORT),
        FAKE_STRIPE_WEBHOOK_URL: `http://localhost:${API_PORT}/api/webhooks/stripe`,
        FAKE_STRIPE_WEBHOOK_SECRET: FAKE_WEBHOOK_SECRET,
        // Le webhook arrive après le retour sur le site, comme souvent avec Stripe : la page doit l'attendre.
        FAKE_STRIPE_WEBHOOK_DELAY_MS: '1500',
      },
      reuseExistingServer: false,
    },
    {
      command: 'npm run start -w server',
      url: `http://localhost:${API_PORT}/api/health`,
      env: {
        PORT: String(API_PORT),
        DATABASE_PATH: './server/e2e.db',
        STAFF_ACCOUNTS: 'S-0001:4826,S-0002:1357:employe',
        RECO_API_URL: `http://localhost:${RECO_MOCK_PORT}`,
        // Envoi des événements au mock toutes les secondes (5 s en vrai) pour des tests rapides
        RECO_EVENTS_INTERVAL_MS: '1000',
        STRIPE_SECRET_KEY: 'sk_test_e2e',
        STRIPE_WEBHOOK_SECRET: FAKE_WEBHOOK_SECRET,
        STRIPE_API_BASE: `http://localhost:${FAKE_STRIPE_PORT}`,
        SITE_URL: `http://localhost:${WEB_PORT}`,
      },
      // Jamais réutiliser un serveur déjà lancé : il pourrait viser une autre base ou une autre API.
      reuseExistingServer: false,
    },
    {
      // Site construit (comme en production), pour le mode hors ligne : le service worker n'est actif qu'après le build.
      command: `npm run build -w web && npm run preview -w web -- --port ${PREVIEW_PORT} --strictPort`,
      url: `http://localhost:${PREVIEW_PORT}/api/health`,
      env: { API_URL: `http://localhost:${API_PORT}` },
      timeout: 240_000,
      reuseExistingServer: false,
    },
    {
      command: `npm run dev -w web -- --port ${WEB_PORT} --strictPort`,
      // On attend que le proxy /api réponde : le site et l'API sont alors bien reliés.
      url: `http://localhost:${WEB_PORT}/api/health`,
      env: { API_URL: `http://localhost:${API_PORT}` },
      reuseExistingServer: false,
    },
  ],
});
