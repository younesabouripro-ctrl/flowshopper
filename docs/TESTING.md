# Tests (équipe Web)

## 1. Strategy

Trois niveaux, du plus rapide au plus proche du villageois :

| Niveau | Outil | Ce qu'il vérifie | Durée |
| --- | --- | --- | --- |
| Unitaires serveur | Vitest + `app.inject()` (Fastify) sur une base SQLite en mémoire | Règles métier et routes : connexion, panier, commandes, événements, recommandations, préférences, envoi au service | ~10 s |
| Unitaires site | Vitest + Testing Library (jsdom) | Composants et pages tels qu'un utilisateur les voit (rôles, textes, focus), API simulée | ~15 s |
| Bout en bout | Playwright, sur ordinateur et smartphone, avec axe-core | Parcours complets dans un vrai navigateur, avec le vrai serveur et le mock du service de recommandation | ~3 min |

Principe : chaque règle est testée au niveau le moins cher qui la prouve, et chaque parcours important pour un profil (Tortimer, Blathers, Gulliver, voir `CONTRACT.md` §3) a au moins un test de bout en bout. Les pannes du service de recommandation (lent, arrêté, en démarrage) sont testées aux trois niveaux, car « la boutique marche toujours » est une exigence du sujet.

## 2. Unit

281 tests au 05/12/2026 (166 serveur, 115 site), plus les 44 tests du mock écrits par l'équipe AI (`npm run test:mock`).

| Fichier | Tests | Ce qui est couvert |
| --- | --- | --- |
| `server/test/app.test.ts` | 10 | Santé, import des 896 produits, recherche, pagination, catégories, fiche produit, réception des événements (lots JSON ou `sendBeacon`, rejets avec raison) |
| `server/test/auth.test.ts` | 9 | Inscription, PIN trop facile refusé, blocage après 5 erreurs, session, rôle staff |
| `server/test/cart.test.ts` | 10 | Ajout, quantités (1 à 99, jamais plus que le stock), retrait, vidage, ajout groupé |
| `server/test/catalog.test.ts` | 3 | Lecture des CSV : listes, nombres, préférences déclarées, allergènes non renseignés gardés à `NULL` |
| `server/test/orders.test.ts` | 7 | Historique importé, montants recalculés, accès réservé au villageois concerné |
| `server/test/images.test.ts` | 4 | Photos produit facultatives, tout fichier hors de l'index refusé |
| `server/test/reco.test.ts` | 19 | Client du service : délai de 800 ms, codes d'erreur du contrat, repli `cold_start`, produits en rupture retirés, réordonnancement ignoré s'il ajoute ou retire un produit, équipe de Nook jamais envoyée |
| `server/test/forwarder.test.ts` | 9 | Envoi par lots de 100, rejets gardés avec leur raison, rien de perdu en panne, attente qui double jusqu'à 1 min, préférences envoyées |
| `server/test/preferences.test.ts` | 5 | Lecture et modification, valeurs inconnues refusées (400), réservé aux villageois |
| `server/test/live.test.ts` | 5 | Temps réel sur une vraie connexion WebSocket : compte reconnu, stock à tous, commande et suggestions périmées au seul villageois concerné (préférences, consentements), back-office réservé à l'équipe et messages regroupés, connexion fermée oubliée |
| `server/test/simulator.test.ts` | 5 | Route du simulateur (clé, absente sans `SIMULATOR_KEY`), clé refusée expliquée, villageois effacé remplacé par un autre, 24 sessions réelles en HTTP : tout est marqué simulé, rien n'est refusé, une session qui refuse tout n'envoie rien, aucun code, panier ou consentement de vrai villageois touché ; événements simulés transmis au service ; même graine, même trafic |
| `server/test/admin.test.ts` | 9 | Back-office : accès par rôle (gérant, employé, villageois, visiteur), ventes par période, pires ventes et ruptures, signalement des ruptures au service (une fois, puis retour en stock), pseudonymes (aucun identifiant dans les réponses, stables, introuvables sans la clé), flux et sessions simulées, taux de clic et fonctions jamais utilisées |
| `server/test/mydata.test.ts` | 6 | « Mes données » réservé au villageois ; contenu et partage de chaque action ; confirmation obligatoire ; effacement complet, commandes gardées sous pseudonyme, service prévenu ; service en panne puis prévenu plus tard ; identifiant jamais redonné |
| `server/test/consents.test.ts` | 12 | Enregistrement des choix, nouvelle version du texte, événements refusés sans consentement (sans garder leur contenu), personnalisation et statistiques séparées, statistiques jamais envoyées au service, retrait qui supprime les événements en attente, préférences envoyées seulement avec consentement, suggestions sans identifiant ; identifiant des événements pris dans la session |
| `server/test/payments.test.ts` | 27 | Paiement : passage à la caisse (réservé aux villageois, panier vide, stock insuffisant nommé, minimum de 50 clochettes, Stripe injoignable, paiement non configuré, clé de production refusée) ; webhook sans signature, signé avec une autre clé ou modifié : 400 et rien de traité ; commande confirmée seulement par le webhook (stock baissé, panier vidé, `order_placed`, messages temps réel) ; **même événement reçu deux fois traité une fois** ; autre événement pour le même paiement ignoré ; rupture ou montant différent : remboursé ; remboursement impossible visible ; carte refusée ; page expirée ou abandonnée ; `order_placed` sans `user_id` sans consentement ; back-office pseudonymisé ; effacement ; SDK Stripe contre le faux Stripe |
| `server/test/alerts.test.ts` | 8 | Alertes du back-office : une seule ouverte par problème, aggravation qui redevient nouvelle, fermeture automatique ; service injoignable au 2e échec (gérant seul) puis réglé ; événements refusés regroupés par heure ; vente → stock bas puis rupture ; paiement revenu de Stripe sans webhook depuis 2 min puis réglé par le webhook ; remboursement impossible ; l'envoi au service signale ses pannes et ses refus ; routes réservées à l'équipe, filtrées par rôle, « Vu » enregistré |
| `server/test/budget.test.ts` | 10 | Aide au budget : type de produit (marque et taille retirées) ; budget fixé, lu, retiré, valeurs absurdes refusées, visible dans « Mes données » ; même produit d'une autre marque proposé avec l'économie ; propositions du service de recommandation si moins chères ; identifiant envoyé seulement avec le consentement ; jamais un allergène déclaré ni non renseigné ; régimes et stock respectés ; remplacement à la même quantité, refus clair et panier inchangé si le stock manque |
| `server/test/sharedCart.test.ts` | 8 | Panier partagé : code de 6 caractères lisibles, rejoint même en minuscules avec espaces ; code inconnu, son propre panier, second partage, panier plein refusés ; ajouts de l'invité dans le panier du créateur avec son identifiant, même panier pour tous, panier de l'invité retrouvé intact en partant ; chaque modification poussée à tous les membres, rien pour un panier non partagé ; seul le créateur paie ; arrêt du partage ; effacement d'un invité |
| `web/test/auth.test.tsx` | 8 | Formulaires de connexion et d'inscription, erreurs annoncées |
| `web/test/cart.test.tsx` | 9 | Panier, quantités, messages de la zone d'annonce ; « Payer » ouvre la page Stripe, refus du serveur affiché |
| `web/test/offline.test.tsx` | 4 | Hors ligne : bandeau, ajout au panier gardé et annoncé, envoyé au retour de la connexion ; changement refusé au retour expliqué, « Payer » désactivé avec sa raison ; file d'attente gardée après rechargement ; déconnexion qui l'efface |
| `web/test/sharedCart.test.tsx` | 3 | Partager (code épelé, annonce) ; rejoindre (focus, erreurs, titre « Panier partagé de V-0042 », qui a ajouté quoi, pas de « Payer ») ; modifications et arrivées des autres membres reçues en direct et annoncées |
| `web/test/budget.test.tsx` | 3 | Budget fixé (focus, consigne, erreur annoncée), ce qu'il reste aussi dans le récapitulatif ; dépassement : produit moins cher avec sa raison, remplacé d'un clic, événements et annonce ; propositions à la demande quand le budget n'est pas dépassé |
| `web/test/alerts.test.tsx` | 3 | Panneau d'alertes : gravité écrite, « Vu » ; nouvelle alerte critique reçue en direct et annoncée (`role="alert"`) ; alerte réglée annoncée et gardée 24 h |
| `web/test/payment.test.tsx` | 7 | Page de retour : attend le webhook puis « Commande confirmée » en direct et annoncée ; message d'un autre paiement ignoré ; confirmation qui tarde expliquée ; « Retour » depuis Stripe annule ; remboursement expliqué ; paiement inconnu ; « Mes commandes » mis à jour en direct depuis un autre onglet |
| `web/test/orders.test.tsx` | 6 | Liste et détail des commandes |
| `web/test/pages.test.tsx` | 8 | Accueil, catalogue, fiche produit, recherche |
| `web/test/recommendations.test.tsx` | 10 | Bloc de recommandations : raison affichée, « Ajouter au panier », « Pas intéressé », bloc absent quand le service ne répond pas, « Tout ajouter » |
| `web/test/preferences.test.tsx` | 4 | Première visite, page profil, focus sur le titre |
| `web/test/consent.test.tsx` | 7 | Bandeau : rien n'est envoyé avant le choix, « Tout refuser », « Choisir » (cases décochées, focus), version du texte, choix du visiteur repris sur le compte, « Populaire sur l'île » sans personnalisation, page « Vos données et vos choix » |
| `web/test/backoffice.test.tsx` | 7 | Les 4 vues, un tableau par graphique, période, pseudonymes sans identifiant, sessions simulées, « Actualiser » annoncé, employé limité à « Ventes et stock », accès refusé aux villageois |
| `web/test/mydata.test.tsx` | 4 | Page « Mes données » (tableau des actions), confirmation (erreur annoncée, « Annuler » rend le focus), effacement (focus sur le titre, déconnexion) |
| `web/test/live.test.tsx` | 5 | Attente croissante avant chaque nouvel essai (1 s à 30 s), suggestions rechargées si périmées, reconnexion automatique puis rechargement, stock d'une fiche mis à jour et annoncé, back-office rafraîchi en direct avec l'état de la connexion (WebSocket simulé : `test/fake-websocket.ts`) |
| `web/test/tracking.test.ts` | 3 | Chaque événement attend son consentement ; un retrait vide la file |
| `web/test/events.test.ts` | 7 | File d'événements du navigateur : lots, envoi immédiat quand le lot est plein, rien de perdu en panne, `sendBeacon` à la fermeture, repli sur `fetch keepalive` |
| `web/test/lib.test.ts`, `visual.test.tsx`, `photos.test.ts` | 17 | Prix, visuels des produits, photos par type |

## 3. E2E

38 parcours, chacun joué sur deux tailles d'écran (projets Playwright `ordinateur` = Desktop Chrome et `smartphone` = Pixel 7), soit 76 tests. Les lignes `[vite] ws proxy socket error … ECONNRESET` affichées pendant les tests sont normales : Playwright ferme les navigateurs brutalement à la fin de chaque test, ce qui coupe leur connexion temps réel. Par défaut, le navigateur des tests a déjà tout accepté (`storageState` dans `playwright.config.ts`) ; `consent.spec.ts` part d'un navigateur vierge. Ils tournent avec le vrai serveur (base `server/e2e.db` neuve) et le **mock du service de recommandation** de l'équipe AI (`mocks/reco-api`, port 8011), dont les tests changent le scénario (`slow`, `internal_error`…) pour simuler les pannes. Le paiement passe par un **faux Stripe local** (`mocks/stripe-test`, port 12111) : la CI n'a ni clé ni accès à Stripe ; il envoie des webhooks signés comme Stripe, 1,5 s après le paiement ([`PAYMENT.md`](PAYMENT.md) §7).

| Fichier | Parcours |
| --- | --- |
| `auth.spec.ts` | Un nouveau villageois crée son compte, se déconnecte et se reconnecte ; mauvais PIN ; connexion de l'équipe de Nook ; accessibilité de `/connexion` et `/inscription` |
| `catalog.spec.ts` | Catalogue et recherche ; la vue d'un produit est enregistrée même si la page est fermée juste après ; navigation au clavier avec lien d'évitement ; accessibilité de l'accueil et d'une fiche produit |
| `cart.spec.ts` | Remplir le panier, changer les quantités, le vider ; un visiteur est invité à se connecter |
| `orders.spec.ts` | Un villageois de l'historique retrouve ses commandes et leur détail ; accessibilité de la liste |
| `recommendations.spec.ts` | « Populaire sur l'île » avec une raison par produit ; produits habituels ajoutés au panier ; « Vous aimerez aussi » ; boutique utilisable service en panne ; boutique qui n'attend pas un service lent (> 800 ms) ; événements bien reçus par le service ; panier habituel en un clic ; « Remplacer par… » sur un produit en rupture ; recherche triée selon les habitudes |
| `preferences.spec.ts` | Un nouveau villageois déclare ses préférences et les recommandations les respectent ; un villageois de l'historique les modifie |
| `backoffice.spec.ts` | Le gérant parcourt les 4 vues et le détail d'un villageois (aucun identifiant affiché, axe sur chaque vue) ; l'employé ne voit que « Ventes et stock » ; la vue « Flux de données » se met à jour en direct quand un autre navigateur envoie des événements |
| `mydata.spec.ts` | Un nouveau villageois regarde un produit, le retrouve dans « Mes données », efface son compte, et ne peut plus se connecter ; accessibilité de la page |
| `payment.spec.ts` | Paiement de test : la page attend le webhook signé puis affiche « Commande confirmée » sans recharger, un deuxième onglet « Mes commandes » voit la commande apparaître en direct, le stock baisse, axe sur la page ; carte refusée puis « Retour au site » : paiement annulé, panier et stock intacts ; webhook avec une fausse signature refusé (400) |
| `offline.spec.ts` | Sur le site construit (`vite preview`, port 5176) : le service worker prend la main ; coupure du réseau ; l'accueil et une fiche déjà vue se rechargent ; ajout au panier hors ligne ; axe hors ligne ; au retour, le changement part et le serveur l'a |
| `shared-cart.spec.ts` | Un villageois partage son panier ; un autre le rejoint avec le code tapé en minuscules ; il n'a pas de bouton « Payer » ; le créateur voit l'arrivée puis l'ajout de l'invité sans recharger ; axe ; le créateur arrête le partage et l'invité retrouve son panier en direct |
| `budget.spec.ts` | Un villageois fixe un budget plus bas que son panier ; un produit équivalent moins cher est proposé avec l'économie ; axe ; « Remplacer » change la ligne à la même quantité et le budget est respecté |
| `alerts.spec.ts` | Le gérant a le back-office ouvert ; un villageois paie un produit presque épuisé ; l'alerte « Stock bas » apparaît sans recharger, axe sur la page, « Vu » enregistré |
| `consent.spec.ts` | Un visiteur voit le bandeau, refuse, et aucun événement ne part, ni avant ni après ; un villageois refuse la personnalisation, garde « Populaire sur l'île », puis change d'avis et retrouve « N'oubliez pas… » ; accessibilité du bandeau et de la page des choix |

Sur smartphone, les tests vérifient aussi que la page ne déborde pas horizontalement (largeur de la fenêtre égale à celle de l'écran).

## 4. Accessibility checks

**Automatiques** : axe-core (`@axe-core/playwright`) avec les règles WCAG 2.0, 2.1 et 2.2 niveaux A et AA, sur ordinateur et smartphone. Un test échoue dès qu'une violation est trouvée. Pages contrôlées : page de retour du paiement (« Commande confirmée »), accueil (avec le bloc de recommandations, puis avec le bandeau de consentement), fiche produit, connexion, inscription, première visite, panier, mes commandes et détail d'une commande, « Vos données et vos choix », « Mes données », les 4 vues du back-office et le détail d'un villageois. Les tests unitaires du site cherchent les éléments par leur rôle et leur nom accessible (comme un lecteur d'écran), ce qui vérifie aussi les étiquettes.

**Manuels** : navigation complète au clavier (aussi automatisée dans `catalog.spec.ts`). Le zoom à 200 % et le texte agrandi sont à formaliser ; les contrastes sont contrôlés par axe. Fait le 05/12/2026 : contrôle en noir et blanc de quatre pages (critère 1.4.1, réussi) et parcours complets avec NVDA (réussis). Restent à faire : TalkBack et un essai sur un vrai smartphone. Détail et captures : [`ACCESSIBILITY.md`](ACCESSIBILITY.md) §3.

## 5. Coverage

Seuil : **60 %** des lignes, fonctions, branches et instructions, côté serveur et côté site (`server/vitest.config.ts`, `web/vite.config.ts`). La CI échoue en dessous. Ce seuil est volontairement bas : il empêche d'ajouter du code sans aucun test, sans pousser à écrire des tests inutiles pour gagner des points ; les parcours importants sont garantis par les tests e2e, qui ne comptent pas dans la couverture.

Mesure du 04/12/2026 :

| Partie | Lignes couvertes | Fichier le moins couvert |
| --- | --- | --- |
| Serveur | 96,5 % | `routes/products.ts` (88,6 %) : branches d'erreur du réordonnancement de la recherche |
| Site | 96,3 % | `shop/ProfilePage.tsx` (73 %) : les messages pour un visiteur ou l'équipe de Nook ne sont pas testés en unitaire. `lib/tracking.ts`, longtemps le moins couvert (44 %), est passé à 95 % avec les tests du consentement |

## 6. CI

GitHub Actions (`.github/workflows/ci-web.yml`), à chaque push et chaque pull request, sur le dépôt Epitech et sur le miroir privé (D-18) :

| Job | Étapes |
| --- | --- |
| Tests unitaires + couverture | `npm ci` → `npm run typecheck` → `npm run test:coverage` (échoue sous 60 %) → `npm run test:mock` → rapport de couverture en artefact |
| Tests e2e et accessibilité | `npm ci` → installation de Chromium (3 essais, le serveur de paquets Ubuntu étant parfois indisponible) → `npm run test:e2e` → rapport Playwright en artefact en cas d'échec |

Ce qui bloque un merge : une erreur de type, un test qui échoue, une couverture sous 60 %, une violation d'accessibilité détectée par axe. Aujourd'hui, la règle est respectée par l'équipe (on ne merge qu'avec la CI verte), mais pas encore imposée par GitHub : la protection de la branche `main` demande les droits d'administrateur du dépôt.

## 7. Manual checks

Avant chaque merge d'une fonctionnalité visible :

- [x] Parcours sur ordinateur avec le mock en scénario `normal`, puis `slow` et service arrêté
- [x] Parcours sur un écran de smartphone simulé (outils du navigateur)
- [x] Navigation au clavier : ordre logique, focus visible, aucun piège
- [ ] Zoom à 200 % et texte agrandi, sans perte de contenu (à formaliser)
- [ ] Lecteur d'écran (NVDA sur ordinateur, TalkBack sur Android)
- [ ] Vrai smartphone
- [ ] Avec le vrai service de l'équipe AI

## 8. Commands

```bash
npm run typecheck                                 # TypeScript, serveur + site
npm test                                          # tests unitaires
npm run test:coverage                             # avec couverture (seuil 60 %)
npm run test:mock                                 # le mock respecte CONTRACT.md
npx playwright install --with-deps chromium       # une seule fois
npm run test:e2e                                  # e2e + accessibilité, ordinateur et smartphone
npx playwright test --project=smartphone          # un seul écran
npx playwright test e2e/recommendations.spec.ts   # un seul fichier
npx playwright show-report                        # rapport après un échec
```
