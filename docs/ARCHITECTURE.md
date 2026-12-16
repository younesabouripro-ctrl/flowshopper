# Architecture (équipe Web)

## 1. Overview

```mermaid
flowchart LR
  V["Villageois<br/>navigateur (ordinateur, smartphone)"] -->|HTTPS| W["Site React<br/>web/"]
  W -->|"/api (JSON, cookie de session)"| A["API du site<br/>server/ (Fastify)"]
  A --> DB[("SQLite<br/>catalogue, comptes, paniers,<br/>commandes, événements")]
  A -->|"GET /recommendations, POST /search/rerank<br/>800 ms max"| R["Service de recommandation<br/>équipe AI (ou mocks/reco-api)"]
  A -->|"POST /events, PUT /villagers/…/preferences<br/>en arrière-plan, par lots"| R
  A -->|"page de paiement, remboursement"| S["Stripe (mode test)"]
  S -->|"webhooks signés<br/>(stripe listen en local)"| A
  A -.->|"WebSocket /ws"| W
  BO["Back-office /equipe<br/>(équipe de Nook)"] -->|"/api/admin (rôle vérifié)"| A
```

Le villageois n'utilise que le site React, qui ne parle qu'à l'API du site. L'API garde toutes les données dans un fichier SQLite et est la seule à contacter le service de recommandation de l'équipe AI : elle lui demande des suggestions (en attendant au plus 800 ms, sinon la page s'affiche sans elles), et lui envoie en arrière-plan les événements et les préférences déclarées, sans jamais faire attendre le villageois. L'équipe de Nook utilise le back-office (`/equipe`, dans le même site), où les villageois n'apparaissent que sous pseudonyme. Le paiement passe par une page hébergée par Stripe (mode test) ; la commande n'est confirmée que par le webhook signé que Stripe envoie à l'API. L'API pousse en WebSocket aux navigateurs ouverts ce qui change (commande confirmée, stock, suggestions, back-office).

## 2. Components

| Composant | Rôle | Technologie | Responsable |
| --- | --- | --- | --- |
| Site (`web/`) | Boutique : catalogue, fiche produit, recherche, panier, commandes, recommandations, première visite et profil | React 18, Vite 5, TypeScript, react-router 6, police Figtree et illustrations installées en local | Arezki (Web) |
| API du site (`server/`) | Catalogue, connexion, panier, commandes, réception des événements, appel du service de recommandation, préférences | Node 22, Fastify 5, TypeScript, better-sqlite3 | Arezki (Web) |
| Base du site | Données du site (un fichier) | SQLite (`server/flowshopper.db`) | Arezki (Web) |
| Envoi au service (`server/src/services/forwarder.ts`) | Envoie les événements (lots de 100) et les préférences modifiées, réessaie en cas de panne | Minuterie dans l'API, file d'attente en base | Arezki (Web) |
| Back-office (`web/src/backoffice/`, `server/src/routes/admin.ts`) | 4 vues pour l'équipe de Nook : ventes et stock, données d'un villageois, flux de données, recommandations et usage ; rôles gérant et employé ; pseudonymes | React (graphiques en CSS et SVG, sans bibliothèque), Fastify, SQLite | Arezki (Web) |
| Mode hors ligne (`web/public/sw.js`, `web/src/lib/offline.ts`, `web/src/lib/cart.tsx`, `web/src/components/OfflineBanner.tsx`) | Site installable (manifeste, icônes) ; pages, fiches et photos déjà vues lisibles sans connexion ; panier modifiable hors ligne, changements envoyés au retour ; paiement désactivé hors ligne | Service worker écrit à la main, Cache Storage, `localStorage` (file d'attente du panier) | Arezki (Web, bonus) |
| Panier partagé (`server/src/services/sharedCart.ts`, `web/src/shop/SharedCartPanel.tsx`) | Partager son panier avec un code de 6 caractères, le remplir à plusieurs en direct, qui a ajouté quoi ; seul le créateur paie | SQLite (`shared_carts`, `shared_cart_members`, `cart_items.added_by`), WebSocket (canal `cart:updated`) | Arezki (Web, bonus) |
| Aide au budget (`server/src/services/budget.ts`, `web/src/shop/BudgetSection.tsx`) | Budget du villageois, ce qu'il reste, produits équivalents moins chers (fonction `similar` du service si elle répond, sinon même produit d'une autre marque dans le catalogue), remplacement d'une ligne en un clic | SQLite (`accounts.budget_bells`), client du service de recommandation | Arezki (Web, bonus) |
| Alertes du back-office (`server/src/services/alerts.ts`, `web/src/backoffice/AlertsPanel.tsx`) | Rupture et stock bas après une vente, service de recommandation injoignable, événements refusés, paiement à rembourser ou sans webhook : poussés en direct à l'équipe, réglés d'eux-mêmes | WebSocket (canal `alert:changed`), SQLite (table `alerts`) | Arezki (Web, bonus) |
| Temps réel (`server/src/services/live.ts`, `web/src/lib/live.tsx`) | Pousse aux navigateurs le stock, les suggestions périmées et les changements du back-office ; reconnexion automatique | WebSocket (`@fastify/websocket`, WebSocket du navigateur) | Arezki (Web) |
| Paiement (`server/src/services/payments.ts`, `stripe.ts`, `web/src/shop/PaymentPage.tsx`) | Passage à la caisse, page Stripe, webhook signé, commande confirmée, remboursement si elle ne peut pas l'être | SDK `stripe` (Checkout, vérification de signature), Stripe en mode test ; faux Stripe local pour la CI (`mocks/stripe-test/`) | Arezki (Web) |
| Simulateur de trafic (`server/src/simulator/`) | Sessions de villageois simulés (4 profils) qui passent par l'API du site, événements marqués `simulated` | Node, TypeScript (`npm run simulate`) | Arezki (Web) |
| Service de recommandation | Les 5 fonctionnalités, la recherche réordonnée, réception des événements et préférences | Python (voir la documentation de l'équipe AI) | Zied, Ahmed, Younes (AI) |
| Mock du service (`mocks/reco-api/`) | Remplace le service pendant le développement et les tests, avec des scénarios de panne | Node, sans dépendance | Zied (AI) |
| Tests | Unitaires, e2e ordinateur + smartphone, accessibilité | Vitest, Testing Library, Playwright, axe-core | Arezki (Web) |
| CI | Typecheck, tests, couverture, e2e à chaque push | GitHub Actions (dépôt Epitech + miroir privé, D-18) | Arezki (Web) |

## 3. Data flows

### Navigation et recommandations (repli compris)

```mermaid
sequenceDiagram
  participant N as Navigateur
  participant A as API du site
  participant R as Service de recommandation
  N->>A: GET /api/recommendations/buy_again (cookie)
  Note over A: user_id pris dans la session, jamais fourni par le navigateur<br/>comptes de l'équipe de Nook jamais transmis
  A->>R: GET /recommendations/buy_again?user_id=V-0042&k=4
  alt réponse en moins de 800 ms
    R-->>A: 200 items [product_id, reason]
    Note over A: prix, stock, visuel ajoutés depuis notre catalogue<br/>ruptures et produits inconnus retirés
    A-->>N: 200 { feature, items }
  else no_history (nouveau villageois)
    R-->>A: 404 no_history
    A->>R: GET /recommendations/cold_start
    Note over A: si cold_start échoue ou est vide : GET /recommendations/popular (user_id envoyé, allergies filtrées)
    A-->>N: 200 { feature: cold_start ou popular, fallback: true, items }
  else lent, en panne, warming_up, erreur
    A-->>N: 200 { items: [], unavailable: "timeout" }
    Note over N: le bloc n'apparaît pas, la page reste utilisable
  end
```

Sans consentement à la personnalisation, l'API ne transmet pas l'identifiant : seules les suggestions générales (`popular`, `similar`) sont demandées. La recherche d'un villageois connecté qui l'accepte suit le même principe : l'API fait réordonner tous les résultats (`POST /search/rerank`, 800 ms au plus), ignore une réponse qui ajoute, retire ou double un produit, place les produits en stock avant les ruptures, et garde l'ordre habituel si le service ne répond pas (D-24).

### Événements

Le navigateur ne met en file que les événements autorisés par le consentement du villageois (D-26), et les envoie à l'API par lots (toutes les 5 s ou 20 événements, `sendBeacon` à la fermeture de la page, D-08). L'API répond toujours 202, garde les événements valides en base et les rejets avec leur raison (D-09). Une minuterie envoie ensuite au service les événements en attente, par lots de 100, et les marque envoyés ; en panne, rien n'est perdu et les essais s'espacent jusqu'à 1 minute (D-23). Détails : [`INSTRUMENTATION.md`](INSTRUMENTATION.md).

### Préférences déclarées

Première visite et profil : `PUT /api/me/preferences` enregistre en base, essaie de prévenir le service tout de suite (800 ms au plus), sinon la même minuterie s'en charge (D-25).

### Ruptures signalées au service

Un produit qui passe à 0 en stock (ou qui revient après une rupture) est signalé au service par `PUT /stock/{id}` (`CONTRACT.md` §6), avec la même minuterie et les mêmes réessais que les événements ; le dernier stock envoyé est gardé dans `stock_reports`, que la vue « Ventes et stock » affiche (D-28).

### Effacement d'un compte

« Mes données » → `DELETE /api/me` : le site supprime tout ce qui concerne le villageois et garde ses commandes sous un pseudonyme aléatoire, puis envoie `DELETE /villagers/{id}` au service ; en panne, la demande attend dans `erasures` et repart avec l'envoi des événements (D-27).

### Temps réel

```mermaid
sequenceDiagram
  participant N as Navigateur (back-office ouvert)
  participant A as API du site
  participant V as Autre navigateur ou simulateur
  N->>A: WebSocket /ws (cookie de session)
  A-->>N: hello { account: S-0001, staff }
  V->>A: POST /api/events (lot)
  Note over A: messages regroupés : au plus un toutes les 2 s
  A-->>N: backoffice:updated { views: [flow, recommendations] }
  N->>A: GET /api/admin/flow
  Note over N: la vue se met à jour, annonce discrète (au plus toutes les 30 s)
  Note over N,A: coupure : nouvel essai après 1 s, 2 s, 4 s… 30 s, puis tout est rechargé
```

Le serveur du site garde la liste des navigateurs connectés (`server/src/services/live.ts`) et pousse : le stock à tout le monde, une commande confirmée et des suggestions périmées au seul villageois concerné, et les changements du back-office à l'équipe de Nook (D-31). Le navigateur se reconnecte tout seul (`web/src/lib/live.tsx`) et recharge ce qu'il affiche après une coupure. Détails : `CONTRACT.md` §7.

**Alertes du back-office** (bonus, D-33) : les problèmes qui demandent l'équipe sont détectés là où ils arrivent (le webhook de paiement pour les ruptures et le stock bas, l'envoi au service pour les pannes et les refus, une vérification chaque minute pour les paiements revenus de Stripe sans webhook depuis 2 min). Une seule alerte ouverte par problème (clé `stock:FS-0001`, `reco:down`…), fermée d'elle-même quand il disparaît ; « Vu » la marque comme lue. Chaque changement part en direct sur `alert:changed`.

### Hors ligne

Le service worker (`web/public/sw.js`, actif seulement sur le site construit) garde ce qui a déjà été consulté (D-36) :

| Requête | Stratégie | Hors ligne |
| --- | --- | --- |
| Page (navigation) | Réseau d'abord, copie gardée | Dernière version de l'application |
| Fichiers de l'application (`/assets`, photos, icônes) | Cache d'abord (noms avec empreinte) | Depuis le cache |
| API en lecture (catalogue, fiches, panier, commandes, suggestions…) | Réseau d'abord (4 s au plus), copie gardée | Dernière réponse reçue, ou 503 `offline` si jamais consultée |
| Paiement, webhooks, back-office, simulateur, export « Mes données », WebSocket | Jamais mis en cache | Erreur claire |
| Écritures (POST, PUT, DELETE) | Jamais par le service worker | Le panier les garde (ci-dessous) ; le reste dit « cette action demande une connexion » |

Panier hors ligne (`web/src/lib/cart.tsx`) : chaque changement est appliqué à l'écran et gardé dans le navigateur comme « quantité voulue » par produit. Au retour de la connexion (événement `online`, ou reconnexion du temps réel), les quantités partent une par une (`PUT /api/cart/items/:id`, sans doublon possible même si l'envoi est répété), puis le panier est relu ; un changement refusé (stock épuisé entre-temps) est expliqué. Le paiement est désactivé hors ligne et tant que des changements attendent. À la déconnexion, le cache de l'API et la file d'attente sont effacés de l'appareil.

### Paiement

```mermaid
sequenceDiagram
  participant N as Navigateur
  participant A as API du site
  participant S as Stripe (test)
  N->>A: POST /api/checkout
  A->>S: page de paiement (montant, P-…)
  A-->>N: adresse de la page Stripe
  N->>S: carte de test
  S-->>N: retour /paiement/P-… « en cours de vérification »
  S->>A: webhook signé checkout.session.completed
  Note over A: signature, doublon, stock, puis commande O-… dans une transaction
  A--)N: payment:updated, order:confirmed → « Commande confirmée »
```

La commande n'est créée qu'à la réception du webhook signé, jamais au retour du navigateur (D-32). Le même événement reçu deux fois n'est traité qu'une fois (table `stripe_events`). Le webhook baisse le stock, vide le panier, met `order_placed` en file pour le service de recommandation, signale tout de suite les produits tombés à 0, et prévient en direct le villageois (tous ses onglets), les autres navigateurs (stock) et le back-office. Détails, cas d'échec et tests en local : [`PAYMENT.md`](PAYMENT.md).

## 4. Data model

```mermaid
erDiagram
  accounts ||--o{ sessions : "ouvre"
  accounts ||--o| villagers : "villageois (V-…)"
  accounts ||--o{ cart_items : "panier"
  accounts ||--o| consents : "choisit"
  products ||--o{ cart_items : ""
  villagers ||--o{ orders : "passe"
  orders ||--|{ order_lines : "contient"
  products ||--o{ order_lines : ""
  events }o--o| products : "product_id"
  accounts ||--o{ payments : "paie"
  payments |o--o| orders : "crée (au webhook)"

  consents {
    text account_id PK
    int personalization "suggestions personnalisées"
    int analytics "statistiques d'usage"
    text version "version du texte du bandeau"
    text updated_at
  }

  accounts {
    text id PK "V-0042 ou S-0001"
    text role "villager ou staff"
    text pin_hash "sel:empreinte scrypt, NULL avant le 1er PIN"
    int failed_attempts
    int locked_until "bloqué 15 min après 5 erreurs"
  }
  sessions {
    text token_hash PK "sha256 du jeton du cookie"
    text account_id
    int expires_at "30 jours"
  }
  villagers {
    text id PK
    text declared_diets
    text declared_allergens
    text favorite_categories
    int prefs_pending "1 = à envoyer au service"
  }
  products {
    text id PK "FS-0001"
    text name
    text brand
    text category
    text subcategory
    int price_bells
    int stock
    text allergens "NULL = non renseignés (D-07)"
    text nutriscore
  }
  cart_items {
    text account_id PK
    text product_id PK
    int quantity "1 à 99, jamais plus que le stock"
  }
  orders {
    text id PK
    text villager_id
    int order_number "1re, 2e… commande"
    text ordered_at
    text source "history ou site"
  }
  order_lines {
    text order_id PK
    text product_id PK
    int quantity
  }
  payments {
    text id PK "P-3f9c0a1b2d4e"
    text villager_id "pseudonyme E-… si le compte est effacé"
    text status "pending, paid, cancelled, failed, refunded, refund_failed"
    text lines "JSON : produits, quantités, prix au passage à la caisse"
    int total_bells
    text stripe_session_id
    text order_id "rempli au webhook"
  }
  stripe_events {
    text id PK "evt_… de Stripe"
    text type
    text result "confirmed, refund, doublon, ignoré…"
  }
  events {
    int id PK
    text type
    text session_id
    text user_id
    text payload "JSON complet"
    int simulated
    text forwarded_at "NULL = en attente"
    text forward_error
  }
```

`rejected_events` garde les événements refusés par l'API avec leur raison. `stock_reports` garde le dernier stock signalé au service pour chaque produit ; `accounts.staff_role` le rôle d'un compte de l'équipe (gérant ou employé). `erasures` garde un effacement jusqu'à ce que le service de recommandation l'ait reçu, et `meta` le dernier numéro de villageois attribué (un identifiant effacé n'est jamais redonné). Les produits ont aussi leur description, contenance, prix au kilo ou au litre, labels et valeurs nutritionnelles (colonnes non détaillées dans le schéma). Les montants des commandes sont recalculés avec les prix actuels du catalogue (D-17).

## 5. Technical choices

| Choix | Alternatives considérées | Pourquoi celui-ci | Limites |
| --- | --- | --- | --- |
| Front React + Vite + TypeScript (D-01) | Next.js, SvelteKit | Le plus documenté ; Vite démarre en une seconde ; TypeScript détecte les erreurs avant l'exécution | Pas de rendu côté serveur (premier affichage plus lent sur un vieux téléphone) |
| API Fastify (D-02) | Express, NestJS | Léger, rapide ; `app.inject()` teste les routes sans démarrer de serveur | Moins d'exemples qu'Express |
| SQLite (D-03) | PostgreSQL via Docker | Un fichier, rien à installer ; suffisant pour une épicerie de 1 000 villageois | Un seul processus écrit à la fois ; pas de réplication |
| **Connexion : identifiant + code PIN (D-13)** | Identifiant seul ; mail + mot de passe ; code ou lien par mail ; passkey ; Google | Sans service externe (interdit par le sujet hors paiement) et sans vraie donnée personnelle ; garde les identifiants de l'historique ; un code court, utilisable sur smartphone. PIN haché (scrypt + sel), PIN trop faciles refusés, blocage 15 min après 5 erreurs, cookie `httpOnly` `SameSite=Lax` dont seule l'empreinte est en base | Un tiers peut choisir le PIN d'un villageois de l'historique avant lui ; un PIN à 4 chiffres reste faible (la sécurité n'est pas évaluée) |
| Panier gardé côté serveur (D-19) | Panier dans le navigateur (localStorage) | Suit le villageois sur ses appareils ; le stock est vérifié par le serveur | Une requête par modification |
| Le serveur appelle le service de recommandation (D-21) | Le navigateur l'appelle directement | L'identifiant reste dans la session ; produits complétés et filtrés avec notre catalogue ; délai maîtrisé (800 ms) | Le serveur ajoute un saut réseau (environ 2 ms mesurés) |
| Événements : file d'attente en base, envoi en arrière-plan (D-23) | Envoi immédiat à chaque événement | Aucune perte en panne ; la boutique n'attend jamais | Les événements arrivent au service avec 5 s de retard au plus en temps normal |
| Visuels : photo, sinon photo du type, sinon illustration 3D locale (D-20) | Emojis du système ; emballages dessinés ; photos externes | Aucun service externe ; les photos s'ajoutent petit à petit | Sans photo propre, les produits d'un même type partagent la même image |
| WebSocket natif pour le temps réel (D-31) | Socket.IO ; interrogation régulière (polling) | Une seule dépendance côté serveur, rien côté navigateur ; reconnexion écrite et testée par nous ; pas de requêtes inutiles quand rien ne change | Pas de repli automatique si un proxy bloque les WebSocket (le site reste utilisable, seules les mises à jour en direct manquent) |
| Paiement par la page hébergée de Stripe (Checkout), confirmé par le webhook signé seulement (D-32) | Formulaire de carte intégré au site (Stripe Elements) ; confirmer au retour du navigateur ; demander l'état à Stripe | Aucun numéro de carte sur notre site ; la page Stripe est déjà accessible et traduite ; le webhook est la seule source sûre (le retour du navigateur peut manquer ou être forgé). Stock revérifié au webhook, sinon remboursement | Commande confirmée seulement si `stripe listen` tourne en local ; 1 clochette = 1 centime d'euro, au moins 50 clochettes ; la page Stripe n'est pas aux couleurs du site |
| Mode hors ligne avec un service worker écrit à la main (D-36) | `vite-plugin-pwa` / Workbox ; rien hors ligne | Aucune dépendance ; règles courtes et lisibles (tableau ci-dessus) ; le panier garde des quantités voulues, donc rejouer l'envoi ne double rien | Actif seulement sur le site construit (`npm run build` puis `preview`) ; une page jamais consultée n'est pas disponible hors ligne ; pas de « Tout ajouter » ni de remplacement hors ligne |
| Panier partagé = le panier du créateur, ouvert aux invités par un code (D-35) | Nouveau panier commun séparé ; lien d'invitation ; paiement partagé entre membres | Rien à fusionner ni à copier : les règles du panier (stock, quantités) et le paiement marchent sans changement ; l'invité retrouve son propre panier intact en quittant ; un code court se dicte à voix haute | Un seul payeur ; 4 invités au plus ; un code qui circule permet de rejoindre tant que le créateur n'arrête pas le partage |
| Aide au budget : propositions du service (`similar`, mode `replace`) puis repli sur le catalogue (même type de produit, autre marque, même rayon) ; remplacement seulement au clic (D-34) | Remplacer automatiquement ; seulement le service ; seulement le catalogue | Marche même service en panne ; 869 des 896 produits appartiennent à un type vendu par plusieurs marques (363 types), donc le catalogue a souvent un équivalent moins cher ; jamais un allergène déclaré ni un allergène non renseigné quand le villageois en a déclaré (D-07) ; un régime respecté par le produit d'origine l'est par le remplaçant | Le budget ne part jamais au service : les propositions ne le connaissent pas, le site les trie par économie |
| Alertes réglées d'elles-mêmes, une par problème, et « Vu » séparé de « réglé » (D-33) | Notifications qu'on ferme à la main ; une alerte à chaque événement | Pas de doublons ni d'alerte oubliée ouverte : l'état affiché suit l'état réel ; « Vu » dit seulement que quelqu'un l'a lue | Pas de réapprovisionnement dans le site : une rupture se règle quand le stock remonte (base modifiée), sinon elle reste ouverte |
| Back-office dans le même site, sur `/equipe` (D-28) | Application séparée | Même connexion, mêmes composants accessibles, une seule commande à lancer | Le code du back-office est envoyé aussi aux villageois (sans données : tout passe par `/api/admin`, qui vérifie le rôle) |
| Pseudonyme = HMAC-SHA256 de l'identifiant avec une clé secrète tirée au hasard (D-28) | Numéro aléatoire stocké pour chaque villageois ; empreinte sans clé | Stable d'une visite à l'autre, sans table de correspondance ; impossible à recalculer sans la clé (une empreinte sans clé se retrouve en essayant les 1 000 identifiants) | Qui a accès à la base a la clé : la pseudonymisation protège l'écran du back-office, pas la base |
| CI sur un dépôt miroir en plus du dépôt Epitech (D-18) | Runner auto-hébergé ; CI locale seulement | GitHub Actions était bloqué par la facturation de l'organisation ; le miroir privé garde une CI verte et vérifiable | Deux dépôts à pousser ; Actions remarche sur le dépôt Epitech depuis le 01/12 |

## 6. Performance

Mesures du 01/12/2026, API en mode développement (`tsx`) avec le mock de l'équipe AI, 60 requêtes par ligne, sur la machine de l'équipe Web (2 cœurs, 7 Go de RAM, Node 22) :

| Requête | Médiane | 95e centile |
| --- | --- | --- |
| Catalogue, page 1 (`GET /api/products`) | 1,0 ms | 1,9 ms |
| Fiche produit | 0,5 ms | 2,0 ms |
| Recherche « milk », visiteur | 1,2 ms | 1,4 ms |
| Recherche « milk », villageois (réordonnée par le service) | 3,0 ms | 9,0 ms |
| Recommandations `popular` | 2,6 ms | 4,6 ms |
| Recommandations `buy_again` | 2,3 ms | 3,6 ms |
| Recommandations `similar` | 2,1 ms | 2,8 ms |
| Mes commandes | 2,1 ms | 2,6 ms |

Ressources : l'API utilise environ 260 Mo de mémoire en développement, le mock environ 180 Mo ; la base pèse 32 Mo avec l'historique importé ; le premier démarrage (import des CSV compris) prend 4,2 s.

**Back-office** (même machine, base complète : 24 835 commandes, 421 220 lignes) :

| Requête | Avant | Après optimisation |
| --- | --- | --- |
| Ventes et stock, 30 derniers jours | 802 ms | 15 ms |
| Ventes et stock, tout l'historique | 885 ms | 179 ms |
| Liste des villageois (pseudonymes) | 5 ms | — |
| Un villageois | 2 ms | — |
| Flux de données, recommandations et usage | < 1 ms | — |

Optimisation : la première version recomptait les 421 220 lignes de commande trois fois (meilleures ventes, pires ventes, totaux), en parcourant les lignes avant les dates. La version actuelle parcourt d'abord les commandes de la période (index sur la date), puis leurs lignes, une seule fois, et fait les classements en mémoire (896 produits).

**Vrai service de l'équipe AI** (06/12/2026, même PC sous WSL, service démarré, 10 appels par ligne, `k=6`, appel direct sur `localhost:8000`) :

| Appel | Médiane | Maximum |
| --- | --- | --- |
| `popular` | 11 ms | 68 ms |
| `similar` (FS-0001, `mode=similar`) | 2 ms | 5 ms |
| `usual` (V-0001) | 23 ms | 68 ms |

Objectif du contrat (moins de 300 ms par appel une fois démarré) : atteint. Côté boutique, aucune optimisation n'a été nécessaire : les temps sont très en dessous des 800 ms d'attente maximale. Reste à faire : la même mesure sur la machine de l'équipe AI.

## 7. Known limits

- Paiement : sans `stripe listen` (ou serveur éteint), un paiement encaissé par Stripe reste « en attente » sur le site ; Stripe renvoie le webhook plus tard. Un remboursement qui échoue (`refund_failed`) est à faire à la main dans le tableau de bord Stripe. Le stock n'est pas réservé pendant le paiement : il est revérifié au webhook, et le paiement est remboursé s'il manque.
- Le catalogue est en anglais : une recherche en français (« lait ») ne trouve rien.
- Les ajouts au panier depuis la page panier ont la source `cart`, absente du contrat : le service les rejette (D-23, proposition d'ajout au contrat).
- Connexion : un PIN à 4 chiffres, et un tiers peut choisir le PIN d'un villageois de l'historique avant lui.
- SQLite : un seul processus écrit à la fois ; adapté à la démonstration, pas à une vraie charge.
- Le merge n'est pas encore bloqué par la CI : la règle de protection de `main` demande les droits d'administrateur du dépôt.
- Performances mesurées avec le mock et avec le vrai service, mais sur une seule machine.
