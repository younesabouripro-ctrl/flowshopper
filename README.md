# Flowshopper

## 1. Presentation

Partie Web de Flowshopper, l'épicerie en ligne de Tom Nook : la boutique des villageois (catalogue, panier, recommandations, profil) et son serveur. Elle s'appuie sur le service de recommandation de l'équipe AI, dont elle affiche les suggestions et à qui elle envoie les événements et les préférences déclarées (contrat : [`CONTRACT.md`](CONTRACT.md)). La boutique reste utilisable quand ce service est lent ou arrêté.

| Dossier | Contenu |
| --- | --- |
| `server/` | API du site (Node + Fastify + SQLite) : catalogue, comptes, panier, commandes, événements, recommandations, préférences |
| `web/` | Site React : boutique (`src/shop/`), composants (`src/components/`), illustrations des produits (`public/produits/`) |
| `e2e/` | Tests de bout en bout Playwright (ordinateur + smartphone) et accessibilité (axe-core) |
| `src/api/` | Service de recommandation de l'équipe AI (Python + FastAPI), conforme à `CONTRACT.md` |
| `mocks/reco-api/` | Mock du service de recommandation, conforme à `CONTRACT.md` (Zied, équipe AI) |
| `docs/` | Documentation Web (tableau en section 7) |
| `data/` | CSV fournis par le sujet |

## 2. Prerequisites

- Node.js 20 ou plus récent (testé avec Node 22), npm 10
- Pour le service de recommandation : Python 3.12 ou plus récent (testé avec 3.14), puis `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`
- Git
- Machine minimale : 2 cœurs, 4 Go de RAM (mesuré : l'API utilise environ 260 Mo en développement, le mock environ 180 Mo)
- Pour les tests e2e : Chromium installé par Playwright (commande en section 6)

## 3. Installation

```bash
git clone <url-du-depot>
cd B-SPE-313-PAR-3-1-flowshopper-12
npm install
cp .env.example .env
```

La base SQLite est créée et remplie automatiquement au premier lancement (catalogue, villageois, puis historique de 24 835 commandes en 4 s environ). Pour réimporter les CSV : `npm run seed`. Une base existante reçoit automatiquement les colonnes ajoutées depuis (rien n'est effacé).

## 4. Configuration

Toutes les variables sont dans [`.env.example`](.env.example), avec des valeurs d'exemple. Aucun secret ne doit être commité.

| Variable | Rôle | Exemple |
| --- | --- | --- |
| `PORT` | Port de l'API du site | `3001` |
| `DATABASE_PATH` | Fichier SQLite du site | `./server/flowshopper.db` |
| `CATALOG_CSV` | Catalogue fourni | `./data/flowshopper_catalog.csv` |
| `USERS_CSV` | Villageois fournis (préférences déclarées) | `./data/flowshopper_users.csv` |
| `ORDERS_CSV` | Historique de commandes fourni (importé au premier lancement) | `./data/flowshopper_orders.csv` |
| `PRODUCT_IMAGES_DIR` | Photos facultatives d'un produit précis (`FS-0001.jpg`…) | `./data/images` |
| `STAFF_ACCOUNTS` | Comptes de l'équipe de Nook, « identifiant:PIN[:rôle] » ; rôle `gerant` (par défaut, tout le back-office) ou `employe` (« Ventes et stock » seulement) | `S-0001:4826,S-0002:1357:employe` |
| `COOKIE_SECURE` | Cookie de session réservé au HTTPS | `false` |
| `API_URL` | URL de l'API vue par le front | `http://localhost:3001` |
| `RECO_API_URL` | Service de recommandation (ou son mock) ; vide = désactivé | `http://localhost:8000` |
| `RECO_TIMEOUT_MS` | Attente maximale d'une recommandation, au-delà le bloc n'apparaît pas | `800` |
| `RECO_EVENTS_INTERVAL_MS` | Intervalle d'envoi des événements et préférences au service | `5000` |
| `RECO_API_HOST` | Adresse d'écoute du service de recommandation | `127.0.0.1` |
| `RECO_API_PORT` | Port du service de recommandation | `8000` |
| `SIMULATOR_KEY` | Clé du simulateur de trafic, en développement seulement ; vide = simulateur désactivé | `demo-simulateur` |
| `STRIPE_SECRET_KEY` | Clé secrète Stripe **de test** (`sk_test_…`) ; vide = paiement désactivé ; une clé `sk_live_` est refusée | `sk_test_…` |
| `STRIPE_WEBHOOK_SECRET` | Clé de signature des webhooks, affichée par `stripe listen` | `whsec_…` |
| `SITE_URL` | Adresse du site vue par le navigateur, pour revenir de la page Stripe | `http://localhost:5173` |
| `STRIPE_API_BASE` | Tests e2e seulement : faux Stripe local (`mocks/stripe-test`) ; vide = vrai Stripe | *(vide)* |
| `RECO_MOCK_PORT` | Port du mock du service de recommandation | `8000` |
| `RECO_MOCK_SCENARIO` | Scénario du mock : `normal`, `slow`, `warming_up`, `internal_error`, `empty` | `normal` |
| `RECO_MOCK_SLOW_MS` | Délai du scénario `slow`, en ms | `1500` |
| `RECO_MOCK_WARMUP_MS` | Durée du `warming_up` du mock au démarrage, en ms | `0` |

Photos par type de produit (facultatives) : déposer `baguette.jpg`, `fromage.jpg`… dans `web/src/assets/photos/` (liste et liens dans le [README du dossier](web/src/assets/photos/README.md)).

## 5. Launch

| Partie | Commande | URL ou port |
| --- | --- | --- |
| Service de recommandation (équipe AI) | `.venv/bin/python -m src.api` | http://localhost:8000/health (`warming_up` pendant environ 3 s, puis `ok`) ; routes documentées sur http://localhost:8000/docs |
| Mock du service de recommandation (équipe AI) | `npm run mock:reco` | http://localhost:8000/health — voir [`mocks/reco-api/README.md`](mocks/reco-api/README.md) |
| Site + API (développement) | `npm run dev` | http://localhost:5173 (API sur http://localhost:3001) |
| API seule | `npm run start -w server` | http://localhost:3001/api/health |
| Back-office (équipe de Nook) | inclus dans le site : `npm run dev` | http://localhost:5173/equipe (compte `S-0001`) |
| Simulateur de trafic | `npm run simulate` (le site doit tourner, avec `SIMULATOR_KEY` dans le `.env`) | Envoie vers l'API du site — voir [`docs/SIMULATOR.md`](docs/SIMULATOR.md) |
| Site construit, avec le mode hors ligne | `npm run build -w web && npm run preview -w web` | http://localhost:4173 (le service worker n'est actif que sur le site construit) — voir [`docs/BONUS.md`](docs/BONUS.md) |
| Transfert des webhooks Stripe | `stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,payment_intent.payment_failed --forward-to localhost:3001/api/webhooks/stripe` ([CLI Stripe](https://docs.stripe.com/stripe-cli), après `stripe login`) | Affiche la clé `whsec_…` à mettre dans `STRIPE_WEBHOOK_SECRET` — voir [`docs/PAYMENT.md`](docs/PAYMENT.md) §7 |

Pour une démonstration complète : un terminal pour le service de recommandation (`.venv/bin/python -m src.api`, ou le mock avec `npm run mock:reco`), un autre pour `npm run dev`, un troisième pour `stripe listen` (paiement). Le service et le mock écoutent tous deux sur le port 8000 : lancer l'un ou l'autre.

Cartes de test Stripe : `4242 4242 4242 4242` (acceptée), `4000 0000 0000 0002` (refusée), `4000 0025 0000 3155` (3-D Secure) ; date future et code au choix.

### Comptes de démonstration

| Qui | Identifiant | Code PIN |
| --- | --- | --- |
| Villageois de l'historique | `V-0001` à `V-1000` | Choisi à la première connexion |
| Nouveau villageois | Attribué à l'inscription (`V-1001`…) | Choisi à l'inscription |
| Équipe de Nook, gérant | `S-0001` | Celui de `STAFF_ACCOUNTS` (`4826` dans l'exemple) |
| Équipe de Nook, employé | `S-0002` | `1357` dans l'exemple |

## 6. Tests

```bash
npm run typecheck        # TypeScript, serveur + site
npm test                 # tests unitaires (serveur + site)
npm run test:coverage    # avec couverture, échoue sous 60 %
npx playwright install --with-deps chromium   # une seule fois
npm run test:e2e         # e2e ordinateur + smartphone, accessibilité ; lance le mock tout seul
npm run test:mock        # le mock du service de recommandation respecte CONTRACT.md
.venv/bin/python -m pytest tests   # équipe AI : modèles, évaluation et service de recommandation
```

Détails : [`docs/TESTING.md`](docs/TESTING.md).

## 7. Documentation

| Document | Contenu |
| --- | --- |
| [`CONTRACT.md`](CONTRACT.md) | Contrat entre les équipes Web et AI (commun) |
| [`DECISIONS.md`](DECISIONS.md) | Décisions des deux équipes, la plus récente en premier (commun) |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Vue d'ensemble, composants, flux, modèle de données, choix techniques, performances, limites |
| [`docs/ACCESSIBILITY.md`](docs/ACCESSIBILITY.md) | Conventions WCAG appliquées, contrôles, limites |
| [`docs/PRIVACY.md`](docs/PRIVACY.md) | Données collectées, consentements, droits, RGPD |
| [`docs/BONUS.md`](docs/BONUS.md) | Les 4 bonus Web : alertes du back-office, aide au budget, panier partagé, mode hors ligne (où les voir, comment les tester) |
| [`docs/PAYMENT.md`](docs/PAYMENT.md) | Paiement Stripe en mode test : déroulé, webhooks, signature, doublons, cas d’échec, tests en local |
| [`docs/INSTRUMENTATION.md`](docs/INSTRUMENTATION.md) | Événements, collecte, comportement en panne, indicateurs |
| [`docs/SIMULATOR.md`](docs/SIMULATOR.md) | Simulateur de trafic : profils, marquage, lancement |
| [`docs/TESTING.md`](docs/TESTING.md) | Stratégie de test, CI, contrôles manuels |
| [`mocks/reco-api/README.md`](mocks/reco-api/README.md) | Mock du service de recommandation |

## 8. Team

| Membre | Équipe | Parties principales |
| --- | --- | --- |
| Arezki LOUNIS | Web | Site et serveur : catalogue, connexion, panier, commandes, affichage des recommandations, événements, préférences, design, accessibilité, CI, documentation Web |
| Zied | AI | Service de recommandation ; mock `mocks/reco-api` et ses tests |
| Ahmed | AI | Service de recommandation : `buy_again` (« N'oubliez pas… »), `picked_for_you` |
| Younes | AI | Service de recommandation : produits similaires et « Remplacer par… » |

> Les jeux de données utilisés sont fournis par Epitech et ne sont pas inclus dans ce dépôt.
