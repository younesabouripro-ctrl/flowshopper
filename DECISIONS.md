# DECISIONS

Journal des décisions et des désaccords. Une entrée par décision, la plus récente en premier.

---

## 05/12/2026 — D-42 · Recherche réordonnée : historique, puis populaire

**Contexte** : Depuis D-24, le site envoie au service tous les résultats d'une recherche (500 au plus), triés par rayon puis par nom, et garde cet ordre tant que `rerank` n'existe pas. Il fallait choisir comment les réordonner pour chaque villageois.

**Positions** : Pôle AI (Zied). Options mesurées sur des recherches simulées comme celles du site (rayon, type de produit, marque), qui mènent aux produits de la commande suivante de chaque villageois : ordre du site ; popularité ; rayons préférés déclarés ; historique puis popularité (poids choisi sur la validation) ; historique plus affinité de rayon ou rayons déclarés.

**Décision** : Ce que le villageois a déjà acheté d'abord (la commande la plus récente compte le plus), puis le populaire : 0.80 de NDCG@10 contre 0.21 pour l'ordre du site et 0.34 pour la popularité seule (gain réel, 99 % des villageois mieux servis). Sans commande, le populaire. Quand il cherche un produit jamais acheté, l'historique fait moins bien que la popularité, mais jamais moins bien que l'ordre du site. Les rayons déclarés et l'affinité de rayon n'apportent rien : non retenus. Produits contraires à ses allergènes ou régimes, et ruptures : à la fin, sans être retirés. Décidé par Zied.

**Impact** : `rerank()` dans `src/recommend.py`, servi par l'API (38 ms pour 500 résultats) ; le site affiche « Triés selon vos habitudes d'achat » sans changement de son côté. Rapport : `reports/rerank.md`.

**Changement de contrat** : aucun (§5 : statut de la recherche réordonnée).

---

## 04/12/2026 — D-41 · Cold start : rayons déclarés sans commande, historique dès la première

**Contexte** : Le sujet demande une stratégie pour les nouveaux villageois, sans historique ou presque. Depuis D-30, le site se rabat sur `popular` tant que `cold_start` n'existe pas. Trois signaux sont disponibles : la popularité, les rayons préférés déclarés (596 villageois sur 1 000) et les premières commandes.

**Positions** : Pôle AI (Zied). Options mesurées sur des nouveaux villageois simulés (moitié des villageois pour les statistiques, l'autre pour la mesure, puis l'inverse ; 0 à 10 premières commandes) : popularité seule ; rayons déclarés d'abord ; rayons mélangés à la popularité (poids choisi sur la validation) ; historique avec ou sans les rayons ; ressemblance de contenu en plus.

**Décision** : Sans commande, les produits populaires des rayons déclarés d'abord, puis ceux de l'île : gain réel sur la popularité (+0.014 de NDCG@5 pour les villageois qui ont déclaré des rayons). Le mélange choisi sur la validation fait jeu égal (écart non significatif) ; « rayons d'abord » est retenu parce qu'il couvre 50 % de catalogue en plus et que la déclaration du villageois se voit dans ses suggestions. Dès la première commande, ses achats d'abord puis le populaire, sans les rayons déclarés : l'historique triple la qualité (+0.29), et garder les rayons ferait perdre (-0.007, réel). La ressemblance de contenu n'apporte rien : non retenue. Décidé par Zied.

**Impact** : `cold_start()` dans `src/recommend.py`, servi par l'API ; il ne répond jamais `no_history`. Le repli de D-30 reste un filet. Rapport : `reports/cold_start.md`.

**Changement de contrat** : aucun (§5 : statut de `cold_start`).

---

## 04/12/2026 — D-40 · Service de recommandation : FastAPI, état en mémoire, effacement

**Contexte** : Le site avait besoin d'un vrai service HTTP à la place du mock. CONTRACT.md laissait trois questions ouvertes : adresse et framework, filtrage des ruptures, sort de l'historique fourni après un effacement. Le service doit aussi tenir compte de ce que le site envoie (préférences, commandes).

**Positions** : Pôle AI (Zied). Framework : FastAPI (Python, comme les modèles) ou une autre bibliothèque. État reçu du site : base de données ou mémoire. Effacement : supprimer seulement les préférences et les événements, ou aussi ignorer l'historique fourni. Commandes du site : les ignorer, ou les ajouter à l'historique.

**Décision** : FastAPI sur `http://localhost:8000` (`python -m src.api`), mêmes routes et mêmes erreurs que le mock. Les modèles se préparent au démarrage (environ 3 s) ; toutes les routes répondent `warming_up` en attendant. Le service filtre lui-même les ruptures (`PUT /stock/{id}`). Préférences, effacements et commandes reçues sont gardés en mémoire : le site garde ses propres copies et renvoie ce qui est en attente. Un effacement fait aussi ignorer l'historique fourni du villageois ; une commande passée ensuite repart de zéro. Les commandes du site (`order_placed`) rejoignent l'historique, sauf celles du simulateur (D-30). Filet de sécurité commun à toutes les features : k produits au plus, sans doublon, score entre 0 et 1, raison de 120 caractères au plus, et un `rerank` qui modifierait la liste est ignoré. Décidé par Zied.

**Impact** : Questions 1 à 3 de CONTRACT.md tranchées par l'implémentation, à confirmer au point d'équipe. `picked_for_you` répond `no_history` pour un villageois arrivé après le démarrage : le site affiche `cold_start`. Tests : `tests/test_api.py`.

**Changement de contrat** : aucun (les choix suivent les propositions marquées « À valider »).

---

## 05/12/2026 — D-39 · Deux simulateurs : celui du site comme référence, un script Python en complément

**Contexte** : Le simulateur de trafic figurait dans deux listes de tâches au moment d'un changement de répartition ; il existe donc deux versions (D-30 côté site, `simulator/simulate.py` côté IA).

**Positions** : Pôle AI (Younes). Supprimer l'un des deux, ou garder les deux avec des rôles distincts ; choisi : garder les deux. Celui du site passe par la route protégée et fait foi pour le produit. Le script Python, en bibliothèque standard seule, peut aussi écrire les événements dans un fichier (`--out`) pour travailler sur le service de recommandation sans le site.

**Décision** : `docs/SIMULATOR.md` décrit le simulateur du site (D-30). `simulator/README.md` décrit le script Python : quatre profils (Tortimer, Gulliver, Resetti, explorateur), `"simulated": true` sur chaque événement, positions à partir de 1, connexion et consentements avant l'envoi (`--site`), événements invalides sur demande (`--invalid-rate`), `order_placed` seulement avec `--include-orders` (il appartient au site, après le webhook). Décidé par Younes.

**Impact** : Les événements des deux simulateurs sont marqués `simulated: true` et sont à ignorer pour l'entraînement. `mocks/site-events/` fournit des lots valides et invalides pour les tests.

**Changement de contrat** : aucun.

---

## 05/12/2026 — D-38 · Protocole d'évaluation commun dans `src/evaluation.py`

**Contexte** : Le protocole officiel n'est toujours pas fourni (D-15). Chaque feature doit être évaluée de la même façon pour que les tableaux soient comparables.

**Positions** : Pôle AI (Younes). Un seul module plutôt qu'une évaluation par feature : le jour où le protocole officiel arrive, on ne modifie que ce fichier.

**Décision** : split temporel de D-15 (dernière commande = test), K = 5, P@K, R@K, NDCG@K avec erreur standard, couverture du catalogue. Deux modes : « new » (découverte : features 3 et 4) et « repeat » (réachat : features 1 et 2). Les villageois sans commande d'entraînement relèvent du cold start et sont évalués à part. Le protocole retire lui-même les produits exclus et les doublons de la liste d'une approche. Décidé par Younes.

**Impact** : `evaluate()` peut recalculer les features 2 et 4 ; l'écart avec leurs rapports actuels est à vérifier.

**Changement de contrat** : aucun.

---

## 05/12/2026 — D-37 · Feature 3 : similarité à 90 % texte, mode `replace`

**Contexte** : « Vous aimerez aussi » et « Remplacer par… » (contrat §5) doivent proposer des alternatives proches, sans toucher à l'historique d'achat, en respectant allergènes, régimes et stock.

**Positions** : Pôle AI (Younes). Trois ressemblances comparées : texte (TF-IDF), numérique (nutrition, Nutri-Score, prix par unité) et combinaisons (voir `reports/similar.md`). Remplacer `content_similarity.py` par cette version, ou garder les deux ; choisi : garder les deux, car l'hybride de la feature 4 a ses poids validés avec l'ancienne matrice (D-29).

**Décision** : 90 % texte, 5 % prix et nutrition, 5 % rayon. Plus de prix et de nutrition dégrade la mesure d'achat (NDCG@5 de 0,030 à 0,017 à 40 %). Aucune approche ne se distingue de la baseline des produits populaires sur cette mesure (0,030 contre 0,035, écarts dans la marge d'erreur) ; la feature est donc jugée sur ses contrôles : couverture du catalogue de 46,7 % contre 2,6 %, 0 produit en autre taille du même article, 0 allergène déclaré sur 5 734 suggestions, raisons de 120 caractères au plus. Le prix n'est comparé qu'entre produits de même base (kilo, litre, pièce). `mode=similar` : tout produit de même nom, quelle que soit la marque ou la taille, est exclu, et la liste ne garde qu'un produit par nom. `mode=replace` : même rayon ; le même produit d'une autre marque n'est accepté qu'à la même taille. Une route unique `similar` avec `mode` (question 4 du contrat : oui). `src/content_similarity.py` reste utilisé par les features 2 et 4. Décidé par Younes.

**Impact** : `similar()` est disponible pour l'API. « Remplacer par… » peut recevoir une liste vide, ce qui n'est pas une erreur.

**Changement de contrat** : aucun.

---

## À trancher en équipe (D-07 et produits non alimentaires)

D-07 considère un champ allergènes vide comme « non renseigné » et exclut ces produits pour un villageois allergique. Or ce champ est vide pour 100 % des rayons ménage, soins et animaux : un villageois allergique ne reçoit donc jamais de produit non alimentaire (voir `reports/similar.md`). Proposition : pour les catégories non alimentaires, un champ vide veut dire « sans objet ».

---

## 05/12/2026 — D-36 · Mode hors ligne avec un service worker (bonus Web)

**Contexte** : Le kick-off propose comme bonus Web une application utilisable hors ligne. Un villageois sur l'île peut perdre la connexion en faisant ses courses ; le paiement, lui, passe forcément par Stripe.

**Positions** : Pôle Web (Arezki). `vite-plugin-pwa` (Workbox) ou un service worker écrit à la main ; mettre en cache toute l'application ou seulement ce qui a été consulté ; refuser les écritures hors ligne ou les garder pour plus tard.

**Décision** : un service worker écrit à la main (`web/public/sw.js`), sans dépendance, actif seulement sur le site construit. Pages : réseau d'abord, sinon la dernière version de l'application ; fichiers de l'application : cache d'abord ; API en lecture : réseau d'abord, sinon la dernière réponse reçue. Jamais en cache : paiement, webhooks, back-office, simulateur, export « Mes données ». Panier hors ligne : chaque changement est gardé dans le navigateur comme « quantité voulue » par produit et envoyé au retour de la connexion (`PUT`, rejouable sans doublon) ; un refus (stock) est expliqué. Paiement, « Tout ajouter » et remplacement de l'aide au budget demandent une connexion. Bandeau « Vous êtes hors ligne » / « Connexion revenue » annoncé aux lecteurs d'écran. Site installable (manifeste, icônes). À la déconnexion, le cache de l'API et la file d'attente sont effacés de l'appareil. Décidé par Arezki.

**Impact** : Le site reste utilisable sur une connexion qui coupe. Les tests de bout en bout du mode hors ligne tournent sur le site construit (`vite preview`, port 5176).

**Changement de contrat** : aucun.

---

## 05/12/2026 — D-35 · Panier partagé entre villageois (bonus Web)

**Contexte** : Le kick-off propose comme bonus Web un panier partagé entre utilisateurs. Le panier existe déjà côté serveur (D-19), avec ses règles de stock et de quantité, et le paiement ne connaît qu'un panier par villageois.

**Positions** : Pôle Web (Arezki). Nouveau panier commun séparé, ou panier du créateur ouvert aux autres ; invitation par lien ou par code ; un payeur ou un paiement partagé.

**Décision** : le panier partagé est celui du créateur, ouvert par un code de 6 caractères (sans 0/O ni 1/I, saisi sans distinction de casse). Jusqu'à 4 invités ; un villageois n'est que dans un partage à la fois. Les ajouts des invités vont dans le panier du créateur, chaque ligne garde qui l'a ajoutée ; l'invité retrouve son propre panier, intact, en quittant. Seul le créateur paie (la commande est à son nom) ; l'invité lit pourquoi il n'a pas de bouton « Payer ». Chaque modification est poussée en direct à tous les membres (canal WebSocket `cart:updated`) et annoncée aux lecteurs d'écran. Effacement d'un compte : il quitte le partage (ou l'arrête s'il l'a créé), et son identifiant disparaît des lignes ajoutées. Décidé par Arezki.

**Impact** : Aucun changement des règles du panier ni du paiement. Les membres voient l'identifiant `V-…` des autres membres, et seulement eux.

**Changement de contrat** : §7 : canal `cart:updated` (section Web, aucun impact pour l'équipe AI).

---

## 05/12/2026 — D-34 · Aide au budget avec propositions moins chères (bonus Web)

**Contexte** : Le kick-off propose comme bonus Web une aide au budget avec des suggestions. Le catalogue vend souvent le même produit sous plusieurs marques (363 types de produits, 869 des 896 produits), à des prix très différents.

**Positions** : Pôle Web (Arezki). Remplacer automatiquement ou proposer ; propositions du service de recommandation, du catalogue, ou des deux ; envoyer le budget au service ou non.

**Décision** : le villageois fixe un budget (50 à 1 000 000 clochettes) sur son compte ; le panier dit ce qu'il reste, ou de combien il est dépassé. Au-delà (ou à sa demande), le site propose pour chaque ligne un produit équivalent moins cher : d'abord ceux de la fonction `similar` du service (mode `replace`), puis le même produit d'une autre marque dans le même rayon ; la plus grosse économie est gardée, avec sa raison. Jamais un allergène déclaré, ni un produit aux allergènes non renseignés si le villageois en a déclaré (D-07) ; un régime respecté par le produit d'origine doit l'être par le remplaçant ; stock suffisant. Rien n'est remplacé sans un clic sur « Remplacer », qui garde la quantité. Le budget n'est jamais envoyé au service ; il apparaît dans « Mes données » et disparaît avec le compte. Décidé par Arezki.

**Impact** : Fonctionne même sans le service de recommandation. Deux fonctions suivies en plus dans les statistiques d'usage : `budget_set`, `budget_replace`.

**Changement de contrat** : aucun (la fonction `similar` en mode `replace` existe déjà, §5).

---

## 04/12/2026 — D-33 · Alertes du back-office en direct (bonus Web)

**Contexte** : Le kick-off propose des bonus Web, dont des alertes dans le back-office. La vue « Ventes et stock » montre déjà le stock bas et les ruptures, mais il faut l'ouvrir pour les voir. En testant le paiement, un webhook perdu (`stripe listen` arrêté) est resté invisible : le paiement restait « en attente » sans que personne ne soit prévenu.

**Positions** : Pôle Web (Arezki). Notifications à fermer à la main, ou alertes qui suivent l'état réel ; une alerte par événement, ou une par problème ; tout le personnel ou selon le rôle.

**Décision** : une alerte par problème (clé `stock:FS-0001`, `reco:down`, `payment:P-…`, `rejected:<heure>`), fermée d'elle-même quand le problème disparaît, et « Vu » séparé de « réglé ». Alertes : rupture (critique) et stock bas (5 ou moins) après une vente ; service de recommandation injoignable après 2 échecs d'affilée (critique, gérant seul) ; événements refusés par le service, regroupés par heure (gérant seul) ; paiement à rembourser (critique) ; paiement revenu de Stripe sans webhook depuis 2 min. Poussées sur le canal WebSocket `alert:changed` ; panneau en tête de chaque vue, gravité écrite en toutes lettres, alerte critique annoncée tout de suite aux lecteurs d'écran. Aucune alerte ne nomme un villageois. Décidé par Arezki.

**Impact** : L'équipe voit les problèmes sans ouvrir la bonne vue. Pas de réapprovisionnement dans le site : une rupture reste ouverte tant que le stock n'est pas remonté.

**Changement de contrat** : §7 : canal `alert:changed` (section Web, aucun impact pour l'équipe AI).

---

## 04/12/2026 — D-32 · Paiement Stripe en mode test, confirmé par le webhook

**Contexte** : Le sujet demande un paiement par un prestataire en mode test. Une commande n'est confirmée qu'à la réception du webhook du prestataire : le site baisse alors le stock, met à jour le back-office en direct et prévient le service de recommandation des ruptures. Les signatures des webhooks sont vérifiées, et un événement reçu deux fois n'est traité qu'une fois. Les clochettes ne sont pas une monnaie acceptée par Stripe.

**Positions** : Pôle Web (Arezki). Page de paiement hébergée par Stripe (Checkout) ou formulaire de carte intégré au site (Elements) ; confirmer au retour du navigateur, en demandant l'état à Stripe, ou seulement au webhook ; réserver le stock pendant le paiement ou le revérifier au webhook. Choisi : Checkout (aucun numéro de carte sur le site), confirmation au webhook seulement, stock revérifié au webhook.

**Décision** : Stripe en mode test, clés dans `.env` (une clé `sk_live_` est refusée au démarrage). 1 clochette = 1 centime d'euro, au moins 50 clochettes (minimum de Stripe). Le passage à la caisse crée un paiement `pending` (table `payments`) ; la commande `O-…` n'est créée qu'au webhook `checkout.session.completed` payé, après vérification de la signature sur le corps brut. Chaque événement Stripe est enregistré (`stripe_events`) dans la même transaction que son traitement : un doublon reçoit 200 sans être retraité. Stock épuisé ou montant différent au webhook : pas de commande, paiement remboursé. Le webhook baisse le stock, vide le panier de ce qui a été acheté, crée `order_placed` et prévient en direct (`payment:updated`, `order:confirmed`, `stock:updated`, `backoffice:updated`). `order_placed` part sans consentement (exécution de la commande), mais sans `user_id` si le villageois a refusé la personnalisation. Stripe ne reçoit pas l'identifiant du villageois. En local, `stripe listen` transfère les webhooks ; en CI, un faux Stripe local (`mocks/stripe-test`) envoie des webhooks signés comme Stripe. Décidé par Arezki.

**Impact** : Sans `stripe listen`, un paiement reste « en attente » sur le site jusqu'au webhook. Le back-office montre les paiements (vue « Ventes et stock »). Documenté dans PAYMENT.md.

**Changement de contrat** : §4 : `order_placed` sans `user_id` quand la personnalisation est refusée (à valider avec l'équipe AI : le champ est déjà facultatif) ; §7 : canal `payment:updated` (section Web).

---

## 04/12/2026 — D-31 · Temps réel en WebSocket natif

**Contexte** : Le sujet demande des mises à jour en direct par WebSocket (back-office, stock, suggestions), une connexion qui se rétablit seule après une coupure, et des mises à jour annoncées aux lecteurs d'écran sans les inonder. CONTRACT.md §7 prévoyait Socket.IO.

**Positions** : Pôle Web (Arezki). Socket.IO (reconnexion fournie, mais une dépendance de plus de chaque côté et un protocole à lui), interrogation régulière (simple, mais des requêtes inutiles et un retard), ou WebSocket natif avec une reconnexion écrite par nous. Choisi : WebSocket natif (`@fastify/websocket` côté serveur, rien côté navigateur).

**Décision** : `/ws`, compte lu dans le cookie de session. Canaux : `hello`, `stock:updated` (tous), `order:confirmed` et `recommendations:stale` (le villageois concerné), `backoffice:updated` (l'équipe, regroupé : au plus un message toutes les 2 s). Reconnexion après 1 s, 2 s, 4 s… jusqu'à 30 s, et dès que le réseau revient ; après une coupure, tout ce qui est affiché est rechargé. Le back-office montre l'état de la connexion en toutes lettres et n'annonce une mise à jour en direct qu'au plus une fois toutes les 30 s. Les suggestions se rechargent après un changement de préférences ou de consentement, et quand un produit affiché passe en rupture. Décidé par Arezki.

**Impact** : CONTRACT.md §7 réécrit (section propre au Web, aucun impact pour l'équipe AI). `stock:updated` et `order:confirmed` seront envoyés par le paiement.

**Changement de contrat** : §7 (WebSocket natif, canaux `hello` et `backoffice:updated`).

---

## 04/12/2026 — D-30 · Simulateur de trafic, et repli sur popular quand cold_start ne répond pas

**Contexte** : Le sujet demande un simulateur de trafic dont les sessions sont marquées et filtrables dans le back-office, avec ses profils dans le contrat. Par ailleurs, le vrai service de l'équipe AI (PR #26) n'a pas encore `cold_start` : un nouveau villageois ne voyait aucune suggestion.

**Positions** : Pôle Web (Arezki). Simulateur : envoyer seulement des événements, ou passer par l'API du site comme un navigateur ; choisi : l'API du site, pour exercer toute la chaîne. Comptes : créer de faux villageois (sans historique, ils pollueraient le back-office) ou jouer ceux de l'historique ; choisi : ceux de l'historique, avec une session à part qui ne touche ni à leur code, ni à leur panier, ni à leurs consentements.

**Décision** : `npm run simulate` (`server/src/simulator/`) : 4 profils (habitué 35 %, explorateur 25 %, pressé 25 %, visiteur 15 %), consentements tirés par session (60 % tout, 20 % personnalisation, 20 % rien), graine pour rejouer le même trafic. Route `POST /api/simulator/session` seulement si `SIMULATOR_KEY` est défini, avec cette clé ; ses sessions suivent les consentements du profil simulé, et le serveur marque leurs événements `simulated: true`. Les événements simulés partent au service, marqués. Profils proposés au contrat §3. Repli : si `cold_start` échoue ou est vide, le site demande `popular` avec le `user_id` (allergies filtrées). Décidé par Arezki.

**Impact** : SIMULATOR.md en place. Pour l'équipe AI : valider les profils du simulateur (CONTRACT.md §3), ignorer `simulated: true` pour l'entraînement, et livrer `cold_start` (le repli n'est qu'un filet).

**Changement de contrat** : proposition au §3 (profils du simulateur), à valider.

---

## 04/12/2026 — D-29 · Features 2 et 4 : seuil et poids choisis sur une validation

**Contexte** : Le seuil de confiance de la feature 2 (0,3) et les poids de l'hybride de la feature 4 (0,45 / 0,45 / 0,10) avaient été fixés à la main, les seconds en regardant le test. Le protocole commun (src/evaluation.py) est désormais disponible.

**Positions** : Pôle AI (Ahmed). Options : garder les valeurs à la main ; les choisir sur une validation (avant-dernière commande), comme la feature 1.

**Décision** : Seuil 0,5 et poids 0,6 / 0,3 / 0,1, choisis sur la validation. Évaluations refaites sur le protocole commun (`python -m src.buy_again.evaluate`, `python -m src.picked_for_you.evaluate`). Décidé par Ahmed.

**Impact** : Feature 2 : 83 % de suggestions justes, 99 % des villageois servis. Feature 4 : NDCG@5 0,073 contre 0,035 pour la popularité, couverture 31 %. Rapports mis à jour.

**Changement de contrat** : aucun.

---

## 02/12/2026 — D-28 · Back-office : 4 vues, rôles, pseudonymes, ruptures signalées

**Contexte** : Le sujet demande un back-office pour l'équipe de Nook, construit autour des données que consomme le service de recommandation, avec quatre vues (ventes et stock ; données d'un villageois ; flux de données ; recommandations et usage), des sessions simulées qu'on peut exclure, une pseudonymisation des villageois et des rôles. La vue « Ventes et stock » doit montrer les produits signalés au service comme en rupture.

**Positions** : Pôle Web (Arezki). Application séparée ou pages du site : pages du site (`/equipe`), pour garder la même connexion et les mêmes composants accessibles. Rôles : un seul rôle qui voit tout, ou gérant et employé ; choisi : gérant (4 vues) et employé (« Ventes et stock » seulement). Pseudonyme : numéro aléatoire stocké, empreinte simple ou HMAC avec clé secrète ; choisi : HMAC. Graphiques : bibliothèque ou dessin maison ; choisi : barres en CSS et histogramme en SVG, chacun suivi d'un tableau équivalent.

**Décision** : routes `/api/admin/*` réservées à l'équipe, rôle vérifié par le serveur à chaque requête ; rôle dans `STAFF_ACCOUNTS` (`S-0002:1357:employe`, gérant par défaut). Pseudonyme = 8 caractères d'un HMAC-SHA256 de l'identifiant, clé tirée au hasard au premier démarrage et gardée en base ; aucune réponse du back-office ne contient d'identifiant. Périodes de ventes comptées à partir du dernier jour de l'historique (30 j, 90 j, tout). Ruptures : le site envoie `PUT /stock/{id}` quand un produit passe à 0 ou revient en stock, avec la minuterie des événements (table `stock_reports`). « Actualiser » en attendant le temps réel. En passant : les blocs de suggestions attendent que le choix de consentement soit connu (juste après la connexion, ils partaient avant). Décidé par Arezki.

**Impact** : PRIVACY.md §4, ACCESSIBILITY.md §5 et INSTRUMENTATION.md §5 en place. Optimisation mesurée (ARCHITECTURE.md §6) : ventes sur 30 jours de 802 ms à 15 ms. Pour l'équipe AI : le site appelle maintenant `PUT /stock/{id}` (déjà décrit au §6, encore « À valider »).

**Changement de contrat** : aucun.

---

## 02/12/2026 — D-27 · « Mes données » et effacement du compte

**Contexte** : Le sujet demande une page « Mes données » où le villageois voit son profil et l'efface, ce qui efface aussi ses événements chez le service de recommandation. CONTRACT.md §6 prévoit `DELETE /villagers/{id}` (encore « À valider », et point 3 ouvert : l'historique fourni d'un villageois effacé).

**Positions** : Pôle Web (Arezki). Pour les commandes : tout supprimer (les ventes du back-office changeraient après un effacement) ou les garder détachées de l'identité (une vraie boutique doit garder ses factures). Choisi : les garder sous un pseudonyme aléatoire. Pour la confirmation : une fenêtre (piège à focus, moins accessible) ou un formulaire dans la page en retapant son identifiant. Choisi : le formulaire.

**Décision** : page `/mes-donnees` (`GET /api/me/data`) : compte, panier, commandes, consentements, préférences et 50 dernières actions avec ce qui a été partagé. « Effacer mon compte… » explique ce qui est supprimé et gardé, puis demande de retaper l'identifiant ; `DELETE /api/me` vérifie aussi. En une transaction : compte, sessions, panier, préférences, consentements, événements (et rejets qui le citent) supprimés ; commandes gardées sous un pseudonyme `E-…` sans lien avec lui ; l'identifiant n'est jamais redonné (dernier numéro gardé dans `meta`). Le service est prévenu tout de suite (800 ms) ; en panne, la demande attend dans `erasures` et repart avec l'envoi automatique jusqu'à confirmation (204 ou 404), puis disparaît. En passant : le `user_id` d'un événement vient désormais de la session quand il y en a une (une page ouverte directement envoyait ses premiers événements sans identifiant). Décidé par Arezki.

**Impact** : PRIVACY.md §5 en place. Pour l'équipe AI : le site appelle `DELETE /villagers/{id}` ; il faut valider cette route et décider du point 3 (historique du CSV d'un villageois effacé).

**Changement de contrat** : aucun (route déjà décrite au §6, à valider par l'équipe AI).

---

## 02/12/2026 — D-26 · Consentements RGPD séparés (personnalisation, statistiques)

**Contexte** : Le sujet demande deux consentements séparés, un pour la personnalisation et un pour l'analytics produit, aucun événement envoyé avant le consentement correspondant, et des suggestions non personnalisées pour qui refuse. Jusqu'ici, les événements partaient sans consentement (seule non-conformité notée dans PRIVACY.md). CONTRACT.md §4 dit déjà quel consentement demande chaque événement.

**Positions** : Pôle Web (Arezki). Options envisagées : un consentement unique (refusé : le sujet les veut séparés) ; une fenêtre bloquante (refusée : gêne la navigation et le lecteur d'écran) ; envoyer en attendant le choix (refusé : le sujet interdit tout événement avant le consentement).

**Décision** : bandeau de première visite en haut de la page, non bloquant, avec « Tout accepter », « Tout refuser » (même apparence) et « Choisir » (deux cases décochées). Tant que rien n'est choisi, rien n'est envoyé. Choix gardé dans le navigateur pour un visiteur, en base (`consents` : choix, date, version du texte) pour un compte, repris à la connexion ; redemandé si le texte change. Modifiable à tout moment sur « Vos données et vos choix » (`/confidentialite`, lien en bas de page) et dans « Mon profil ». Le serveur vérifie aussi : événements d'un compte sans consentement refusés sans en garder le contenu ; envoi au service limité aux comptes qui ont accepté ; préférences envoyées seulement avec la personnalisation ; au retrait, les événements pas encore envoyés sont supprimés. Sans personnalisation : l'identifiant n'est pas transmis, seules les suggestions générales (`popular`, `similar`) sont affichées, la recherche garde son ordre normal. Nouvel événement `feature_used` (5 fonctions suivies), gardé sur le site, jamais envoyé au service. Décidé par Arezki.

**Impact** : PRIVACY.md §3 et INSTRUMENTATION.md mis à jour. Les tests e2e partent d'un navigateur qui a déjà tout accepté, sauf `consent.spec.ts`. Pour l'équipe AI : moins d'événements (seulement les villageois qui acceptent), et `user_id` absent des appels de suggestions générales pour ceux qui refusent.

**Changement de contrat** : aucun (`feature_used` reste côté site, comme le prévoit déjà le §4).

---

## 01/12/2026 — D-25 · Première visite et profil : préférences déclarées

**Contexte** : Le sujet demande une première visite (régimes, allergies, rayons) et un profil modifiable ; seul ce que le villageois déclare part vers l'IA (CONTRACT.md §6, `PUT /villagers/{id}/preferences`). Le « cold start » de l'équipe AI s'appuie sur ces préférences.

**Positions** : Pôle Web (Arezki). Les préférences de `users.csv` étaient déjà en base (table `villagers`) ; il manquait la saisie, la modification et l'envoi au service.

**Décision** : après la création d'un compte, page « Bienvenue » (`/bienvenue`) : trois questions facultatives (régime, allergies, rayons préférés), avec « Passer cette étape ». Page « Mon profil » (`/mon-profil`), accessible par l'identifiant dans l'en-tête, pour modifier à tout moment ; un villageois de l'historique y retrouve ses préférences de `users.csv`. Les choix proposés viennent du catalogue (13 allergènes, 16 rayons) ; une valeur inconnue est refusée (400). De vraies cases à cocher, groupées dans des `fieldset` avec légende et explication. Le texte dit ce qui est partagé et rappelle de vérifier l'étiquette. `PUT /api/me/preferences` enregistre en base, marque les préférences « à envoyer » (`prefs_pending`) et essaie aussitôt de prévenir le service (800 ms au plus) ; sinon l'envoi automatique des événements s'en charge, avec la même attente croissante en cas de panne. Réservé aux villageois connectés. Décidé par Arezki.

**Impact** : Les recommandations respectent les allergies et régimes déclarés dès l'enregistrement (vérifié en e2e : plus aucune suggestion avec l'allergène déclaré, ni aux allergènes inconnus). Retouche de forme : `Layout.tsx` et `CartPage.tsx` remis au style du projet (guillemets simples).

**Changement de contrat** : aucun.

---

## 01/12/2026 — D-24 · Panier habituel, « Remplacer par… » et recherche réordonnée

**Contexte** : Il restait trois usages du service de recommandation à afficher (CONTRACT.md §5) : les produits habituels (`usual`), « Remplacer par… » (`similar` avec `mode=replace`) et la recherche réordonnée (`POST /search/rerank`).

**Positions** : Pôle Web (Arezki). Pour le panier habituel, ajouter les produits un par un depuis le navigateur ferait plusieurs requêtes et laisserait un panier à moitié rempli en cas d'erreur ; une route d'ajout groupé traite tout le lot et dit ce qui a été sauté.

**Décision** : page Panier : bloc « Vos produits habituels » avec « Tout ajouter au panier » (`POST /api/cart/items/batch`, 20 produits au plus ; un produit en rupture ou au stock insuffisant est sauté et nommé dans le message ; événements `cart_item_added` avec la source `usual_basket`). Le bloc garde sa place que le panier soit vide ou non, pour que le message reste visible. Fiche d'un produit en rupture : « Remplacer par… » à la place de « Vous aimerez aussi ». Recherche d'un villageois connecté : tous les résultats (500 au plus) sont réordonnés par le service, 800 ms d'attente maximum, sinon ordre habituel ; une réponse qui ajoute, retire ou double un produit est ignorée ; les produits en stock passent avant les ruptures ; la page indique « Triés selon vos habitudes d'achat ». Visiteur et équipe de Nook : ordre habituel, sans appel au service. Décidé par Arezki.

**Impact** : Les 5 fonctionnalités du sujet et la recherche réordonnée sont affichées sur le site, avec repli si le service ne répond pas.

**Changement de contrat** : aucun.

---

## 01/12/2026 — D-23 · Envoi des événements du site au service de recommandation

**Contexte** : CONTRACT.md §4 demande au site d'envoyer ses événements au service, par lots de 100 au plus, pour qu'il apprenne des visites, recherches, paniers et réactions aux recommandations. Jusqu'ici, le site les gardait seulement dans sa base.

**Positions** : Pôle Web (Arezki). Envoyer chaque événement dès sa réception ralentirait la boutique et perdrait les événements pendant une panne. Une file d'attente en base (« boîte d'envoi ») découple les deux.

**Décision** : chaque événement accepté par le site reste en base avec `forwarded_at` vide. Toutes les 5 s (`RECO_EVENTS_INTERVAL_MS`), le serveur envoie au plus 100 événements en attente à `POST /events` (2 s d'attente maximum). Réponse 202 : tout le lot est marqué envoyé ; un événement rejeté par le service garde sa raison dans `forward_error` et n'est pas renvoyé. Panne, lenteur ou `warming_up` : rien n'est marqué, nouvel essai avec une attente doublée (jusqu'à 1 min). Lot refusé en entier (400) : marqué avec la raison, pour ne pas boucler. Seuls les champs du contrat sont transmis ; un identifiant de l'équipe de Nook est remplacé par `null` (§6). Les recherches portent maintenant `result_count`. `GET /api/events/stats` montre les envoyés, les en attente et les rejetés par le service. Décidé par Arezki.

**Impact** : La boutique n'attend jamais l'envoi, et une panne du service ne perd aucun événement. Limite connue : le consentement à la personnalisation (RGPD) n'existe pas encore sur le site ; quand le bandeau sera fait, l'envoi ne transmettra sans consentement que les événements « Aucun » du §4 (filtre à ajouter dans le même service). Les ajouts au panier depuis la page panier ont la source `cart`, absente du contrat : le service les rejette (raison visible dans les statistiques) en attendant une décision d'équipe.

**Changement de contrat** : aucun. Proposition pour la prochaine version : ajouter la source `cart` à `cart_item_added` (§4).

---

## 01/12/2026 — D-22 · Mock du service de recommandation

**Contexte** : L'équipe Web devait afficher les recommandations alors que le service de l'équipe AI n'existe pas encore : `src/recommend.py` n'est qu'une bibliothèque Python, sans API HTTP. Le brouillon du contrat (§8) proposait Arezki comme responsable du mock, « à valider ». La nouvelle répartition proposée par Ahmed à J-5 confie le mock à Zied, tandis qu'Ahmed prend le service FastAPI.

**Positions** : Pôle AI (Zied). Deux options : un mock en Python, comme le futur service, ou en Node, comme le site. Le mock sert surtout à l'équipe Web et à sa CI, qui tournent sous Node. Pour les réponses : des listes fixes prises des exemples du contrat, ou des règles simples sur les vrais CSV.

**Décision** : mock en Node, sans aucune dépendance, dans `mocks/reco-api/` (`npm run mock:reco`, port 8000). Il reprend toutes les routes des sections 4, 5 et 6 du contrat, sur les vrais CSV (popularité, fréquence d'achat, même rayon), avec les mêmes garanties (allergènes, régimes, ruptures) et les mêmes erreurs. Scénarios de panne pour vérifier que la boutique marche sans le service : `slow` (au-delà des 800 ms du site), `warming_up`, `internal_error`, `empty`. Chaque réponse porte l'en-tête `X-Contract-Version`, et 44 tests (`npm run test:mock`) vérifient le contrat route par route dans la CI Web. Proposé par Ahmed, réalisé par Zied, accepté par Arezki, qui l'utilise depuis D-21 (PR #14).

**Impact** : Le Web a branché les recommandations sans attendre l'API (D-21, D-23, D-24), et ses tests e2e couvrent les pannes du service. Les recommandations du mock sont plausibles mais ne mesurent pas la qualité des modèles. Le mock fait aussi oublier l'historique fourni d'un villageois effacé : c'est un choix provisoire, à aligner sur la décision d'équipe sur l'effacement (§6, « À valider »). À chaque nouvelle version du contrat, le mock et ses tests sont mis à jour dans la même pull request.

**Changement de contrat** : §8 du brouillon 0.1.0 (responsable, emplacement, commande et moyen de rester aligné), sans nouvelle version.

---

## 01/12/2026 — D-21 · Affichage des recommandations sur le site (lot 7)

**Contexte** : Le site doit afficher les recommandations du service de l'équipe AI (CONTRACT.md v0.1.0, §5), sans jamais dépendre de lui pour fonctionner. Le mock de Zied (`mocks/reco-api`) reproduit le contrat et ses pannes.

**Positions** : Pôle Web (Arezki). Le navigateur pourrait appeler le service directement, mais il faudrait alors lui confier l'identifiant du villageois et exposer le service. Passer par le serveur du site garde l'identifiant dans la session et permet de compléter les produits avec notre catalogue.

**Décision** : le serveur du site appelle le service (`RECO_API_URL`) et abandonne après 800 ms (`RECO_TIMEOUT_MS`). La route `GET /api/recommendations/:feature` répond toujours 200 : en cas de lenteur, de panne ou de `warming_up`, la liste est vide et le bloc n'apparaît pas. L'identifiant vient de la session ; l'équipe de Nook n'est jamais envoyée au service. `no_history` bascule sur `cold_start` (« Pour bien commencer »). Prix, stock et visuel viennent de notre catalogue ; un produit en rupture ou inconnu est retiré. Accueil : « N'oubliez pas… » (`buy_again`) et « Sélectionnés pour vous » (`picked_for_you`) pour un villageois, « Populaire sur l'île » (`popular`) sinon ; fiche produit : « Vous aimerez aussi » (`similar`). La raison du service est affichée telle quelle sous chaque produit ; bouton « Pas intéressé ». Décidé par Arezki.

**Impact** : La boutique reste utilisable si le service est arrêté, lent ou en erreur (testé en e2e avec les scénarios du mock). Plus tard : envoi des événements au service (`POST /events`), « Remplacer par… », panier habituel en un clic.

**Changement de contrat** : aucun. Le site émet désormais `recommendation_shown`, `recommendation_clicked` et `recommendation_dismissed` (§4) et la source `recommendation` pour `cart_item_added`.

---

## 30/11/2026 — D-20 · Nouvelle identité visuelle, illustrations et photos par type de produit

**Contexte** : Le premier design faisait générique. Le site doit avoir l'air d'une vraie épicerie en ligne, sans service externe (le sujet n'autorise que le paiement en mode test) et sans photo fournie pour les 896 produits.

**Positions** : Pôle Web (Arezki). Référence choisie : Crisp, supermarché en ligne néerlandais primé pour son design. Options pour les visuels : emojis du système (trop « générique »), emballages dessinés aux couleurs des marques (jugés étranges), illustrations 3D, vraies photos.

**Décision** : style inspiré de Crisp : vert-bleu profond (#0d3b3e), corail pour les actions (#cc3b37, contraste AA avec le blanc), un fond pastel par produit, coins nets, bandeau d'accueil avec une nature morte sur socles. Police Figtree installée avec npm (@fontsource), donc servie par le site. Visuel d'un produit, dans l'ordre : sa propre photo (`data/images/FS-0001.jpg`), sinon la photo de son type (`web/src/assets/photos/baguette.jpg`, 95 types listés dans le README du dossier), sinon une illustration 3D Fluent Emoji (Microsoft, licence MIT) copiée dans `web/public/produits`. Cartes du catalogue allégées : nom, marque et contenance, prix, ajout au panier ; Nutri-Score et labels restent sur la fiche. Décidé par Arezki.

**Impact** : Aucun appel externe. Les photos peuvent être ajoutées petit à petit, libres de droits (Unsplash, Pexels). Limite : sans photo propre, les produits d'un même type partagent la même image.

**Changement de contrat** : aucun.

---

## 30/11/2026 — D-19 · Panier gardé côté serveur

**Contexte** : Le lot 2 demande un panier. Rien ne doit entrer dans le panier sans un clic du villageois, et le stock doit être respecté. Le panier doit aussi servir plus tard au paiement (lot 3) et aux recommandations (« Refaire mon panier habituel »).

**Positions** : Pôle Web (Arezki). Deux options : panier dans le navigateur (localStorage) ou panier en base, lié au compte. Le localStorage se perd en changeant d'appareil et ne voit pas le stock réel.

**Décision** : panier en base (table `cart_items`, une ligne par compte et par produit), réservé aux villageois connectés (l'équipe de Nook reçoit 403). Routes : `GET /api/cart`, `POST /api/cart/items`, `PUT` et `DELETE /api/cart/items/:productId`, `DELETE /api/cart`. Quantité de 1 à 99, jamais plus que le stock : 409 `out_of_stock` ou `not_enough_stock` avec la quantité disponible. Le total est recalculé avec les prix actuels. Bouton « Ajouter au panier » sur les cartes et la fiche produit, page `/panier`, compteur dans l'en-tête, annonce pour les lecteurs d'écran. Le bouton « Commander » reste désactivé jusqu'au paiement (lot 3). Décidé par Arezki.

**Impact** : Le panier suit le villageois sur ordinateur et smartphone, et survit au rechargement. Le site envoie `cart_item_added` (avec `source` : catalog, product_page, cart…) et `cart_item_removed`, avec `product_id` et `quantity`.

**Changement de contrat** : deux nouveaux types d'événements, `cart_item_added` et `cart_item_removed` (champs `product_id`, `quantity`, et `source` pour l'ajout). À signaler à l'équipe IA.

---

## 30/11/2026 — D-18 · CI sur un dépôt miroir privé

**Contexte** : Les jobs GitHub Actions du dépôt Epitech ne démarrent plus (« recent account payments have failed or your spending limit needs to be increased »). Le sujet exige une CI à chaque changement. Personne dans l'équipe n'est administrateur du dépôt : un runner auto-hébergé est impossible.

**Positions** : Arezki proposait un runner auto-hébergé (impossible sans droits d'administration). Ahmed a proposé un dépôt miroir.

**Décision** : dépôt miroir privé `Arezkiloun/flowshopper-ci`. Chaque branche y est poussée (`git push mirror <branche>`), et la CI y tourne sur les runners de GitHub. Le lien du run vert est ajouté en commentaire de la pull request Epitech avant le merge. La CI se déclenche désormais sur tous les pushes, et à la main (`workflow_dispatch`). Problème de facturation signalé aux encadrants. Proposé par Ahmed, mis en place par Arezki.

**Impact** : les tests tournent vraiment sur GitHub (premier run vert le 30/11/2026 : 24 tests e2e, tests unitaires et couverture). Limite : le merge sur le dépôt Epitech n'est pas bloqué automatiquement. On retire le miroir dès que la facturation est réglée.

**Changement de contrat** : aucun.

---

## 30/11/2026 — D-17 · Historique des commandes importé, totaux au prix actuel

**Contexte** : Le panier habituel, l'historique du villageois et le back-office ont besoin des 24 835 commandes de `flowshopper_orders.csv` (421 220 lignes). Le fichier ne contient pas les prix payés.

**Positions** : Pôle Web (Arezki). Options envisagées : lire le CSV à chaque requête ; l'importer en base. Pour les totaux : ne pas en afficher ; les calculer au prix actuel du catalogue.

**Décision** : import en base au premier lancement (tables `orders` et `order_lines`, environ 3 secondes), y compris pour une base créée avant ce lot. Chaque commande garde son origine (`history` ou `site`). Les totaux sont calculés au prix actuel du catalogue, et le site l'écrit sous chaque total. Un villageois ne voit que ses propres commandes (page « Mes commandes »). Décidé par Arezki.

**Impact** : requêtes rapides sur l'historique (index par villageois et par produit), base prête pour le panier habituel et le back-office. Limite : les totaux affichés ne sont pas les montants réellement payés.

**Changement de contrat** : aucun.

---

## 30/11/2026 — D-16 · Feature 4 : hybride collaboratif + content-based

**Contexte** : Le sujet impose une feature « Picked for you » hybride, avec une composante collaborative. La feature 3 (similarité content-based) n'est pas encore disponible.

**Positions** : Pôle AI (Ahmed). Options envisagées : attendre la feature 3 ; écrire une similarité minimale. Combinaison par scores pondérés, switching ou re-ranking.

**Décision** : Similarité minimale (TF-IDF sur catégorie, sous-catégorie, nom et description) dans `src/content_similarity.py`, à remplacer par la feature 3. Combinaison par scores pondérés normalisés : SVD 0,45, item-kNN 0,45, content-based 0,10. Décidé par Ahmed.

**Impact** : P@5 de 0,044 contre 0,023 pour la popularité, couverture du catalogue de 29 % contre 2,6 % (`reports/picked_for_you.md`). La feature 3 peut partir de ce fichier.

**Changement de contrat** : aucun.

---

## 24/11/2026 — D-15 · Split d'évaluation provisoire

**Contexte** : Le protocole d'évaluation commun annoncé dans le sujet n'est pas dans les ressources fournies (seulement les 3 CSV).

**Positions** : Pôle AI. Attendre le protocole officiel bloquerait l'équipe AI.

**Décision** : Split temporel provisoire : dernière commande de chaque villageois en test, le reste en entraînement. Le protocole officiel est demandé aux encadrants. Décidé par l'équipe AI.

**Impact** : Les résultats des features 2 et 4 seront recalculés avec le protocole officiel.

**Changement de contrat** : aucun.

---

## 24/11/2026 — D-14 · Répartition des rôles

**Contexte** : Répartir les 5 features du système de recommandation, les éléments partagés et la partie Web. Le kick-off prévoit 2 personnes par équipe.

**Positions** : L'équipe compte 3 profils orientés AI et 1 orienté Web.

**Décision** : Répartition 3 AI + 1 Web, avec le simulateur de trafic et le mock de l'API pris en charge par l'équipe AI. Zied : API, mock, features 1 et 5. Ahmed : features 2 et 4. Younes : protocole d'évaluation, feature 3, filtre allergènes, simulateur. Arezki : Web. Décidé par l'équipe.

**Impact** : Charge du Web plus élevée, compensée par les éléments partagés pris côté AI.

**Changement de contrat** : aucun.

---

## 25/11/2026 — D-13 · Connexion par identifiant + code PIN

**Contexte** : Le sujet demande une connexion simple pour les villageois et pour l'équipe de Nook, au choix de l'équipe, justifiée dans ARCHITECTURE.md. Les comptes doivent garder les identifiants de l'historique (V-0001 à V-1000), et la solidité de la connexion n'est pas évaluée.

**Positions** : Pôle Web (Arezki). Options envisagées : identifiant sans mot de passe ; identifiant + code PIN ; mail + mot de passe ; mail + code reçu par mail ; lien magique par mail ; clé d'accès (passkey) ; connexion Google. Le mail réel et Google sont écartés : ce sont des services externes, interdits par le sujet (seul le paiement peut être externe), et ils feraient entrer de vraies données personnelles.

**Décision** : identifiant (V-0042) + code PIN à 4 chiffres. Le villageois de l'historique choisit son PIN à sa première connexion ; un nouveau villageois choisit son PIN et reçoit un identifiant (V-1001…). L'équipe de Nook a des comptes S-0001… définis dans `STAFF_ACCOUNTS`, avec le rôle « staff ». PIN stocké avec un sel et une empreinte `scrypt` ; PIN trop faciles refusés ; compte bloqué 15 minutes après 5 erreurs ; session de 30 jours dans un cookie `httpOnly`, `SameSite=Lax`, dont seule l'empreinte est en base. La clé d'accès (passkey) est prévue plus tard, en option. Décidé par Arezki.

**Impact** : Rien à retenir d'autre qu'un code court, rien à installer, fonctionne sur ordinateur et smartphone. Limite connue : un tiers pourrait choisir le PIN d'un villageois de l'historique avant lui (acceptable : la sécurité n'est pas évaluée), à rappeler dans ARCHITECTURE.md. Les événements envoyés portent désormais l'identifiant du villageois connecté.

**Changement de contrat** : aucun pour l'instant ; les événements portent `user_id` quand le villageois est connecté.

---

## 24/11/2026 — D-12 · CI GitHub Actions, seuil de couverture à 60 %

**Contexte** : Le sujet exige que le merge soit bloqué quand un test échoue ou que la couverture passe sous le seuil de l'équipe, au minimum 60 % (étape W3 du bootstrap).

**Positions** : Pôle Web (Arezki). Options envisagées : GitHub Actions ou GitLab CI ; seuil à 60 % ou plus haut.

**Décision** : GitHub Actions avec deux jobs : types, tests unitaires et couverture d'un côté, tests de bout en bout et accessibilité de l'autre. Seuil fixé à 60 %, le minimum demandé, pour ne pas bloquer le travail quand arriveront les lots plus difficiles à tester. Décidé par Arezki.

**Impact** : Le seuil est écrit dans `server/vitest.config.ts` et `web/vite.config.ts`. La règle de branche qui bloque le merge reste à activer sur GitHub.

**Changement de contrat** : aucun.

---

## 24/11/2026 — D-11 · Outils de test

**Contexte** : Le sujet demande des tests unitaires et de bout en bout, dont un écran de smartphone, et des contrôles d'accessibilité.

**Positions** : Pôle Web (Arezki). Options envisagées : Vitest ou Jest pour l'unitaire ; Playwright ou Cypress pour le bout en bout.

**Décision** : Vitest (rapide, même outil que Vite), Testing Library pour les pages, Playwright avec deux écrans (ordinateur et Pixel 7), axe-core intégré à Playwright. Décidé par Arezki.

**Impact** : 35 tests unitaires et 10 tests de bout en bout au lot 1 ; couverture d'environ 98 % côté serveur et 95 % côté site.

**Changement de contrat** : aucun.

---

## 24/11/2026 — D-10 · Interface en français, accessible dès le départ

**Contexte** : Les villageois sont peu à l'aise avec l'informatique ; certains voient mal ou n'utilisent que le clavier. Le sujet rend l'accessibilité obligatoire.

**Positions** : Pôle Web (Arezki). Options envisagées : garder les codes anglais du CSV ; traduire et simplifier.

**Décision** : Interface en français, prix « en clochettes », rayons, allergènes et labels traduits. Lien « Aller au contenu », focus visible, labels sur chaque champ, annonces `aria-live`, tailles en `rem`, boutons d'au moins 44 px, mouvement réduit respecté. Décidé par Arezki.

**Impact** : Aucune erreur détectée par axe-core. Traductions centralisées dans `web/src/lib/format.ts`.

**Changement de contrat** : aucun.

---

## 24/11/2026 — D-09 · Réception des événements : réponse 202 et rejets gardés

**Contexte** : Le back-office devra montrer les événements rejetés parce qu'ils ne respectent pas le format (vue « Flux de données »).

**Positions** : Pôle Web (Arezki). Options envisagées : refuser tout le lot à la première erreur ; accepter les valides et garder les rejets.

**Décision** : `POST /api/events` répond toujours 202 avec le nombre d'acceptés et la liste des rejets. Chaque rejet est stocké dans `rejected_events` avec sa raison. Le `text/plain` envoyé par `sendBeacon` est accepté ; les lots de plus de 100 événements sont refusés. Décidé par Arezki.

**Impact** : La future vue « Flux de données » a déjà ses données. Format provisoire : deux types, `product_viewed` et `search_performed`.

**Changement de contrat** : aucun.

---

## 24/11/2026 — D-08 · Envoi des événements par lots, avec sendBeacon

**Contexte** : Le sujet exige des événements envoyés par lots, qui ne ralentissent jamais la navigation, et un site qui continue de marcher si la collecte échoue (étape W1 du bootstrap).

**Positions** : Pôle Web (Arezki). Options envisagées : un appel par événement ; une file envoyée par lots.

**Décision** : Une file (`web/src/lib/events.ts`) envoie toutes les 5 secondes ou dès 20 événements, et se vide par `navigator.sendBeacon` quand la page se ferme ou passe en arrière-plan. En cas d'échec réseau ou serveur, le lot est renvoyé plus tard ; un lot refusé (4xx) est abandonné. La file garde au plus 500 événements. Décidé par Arezki.

**Impact** : La dernière vue de produit n'est pas perdue, ce que prouve un test de bout en bout. La file ne lève jamais d'erreur.

**Changement de contrat** : aucun.

---

## 24/11/2026 — D-07 · Allergènes vides = « non renseignés »

**Contexte** : 603 produits sur 896 ont un champ allergènes vide. Le sujet impose qu'un champ inconnu ne soit jamais traité comme sûr.

**Positions** : Pôle Web (Arezki). Options envisagées : vide = aucun allergène (liste vide) ; vide = non renseigné (`null`).

**Décision** : `null`, donc non renseigné. Le site affiche « Allergènes non renseignés : vérifiez l'emballage », jamais « Aucun allergène ». Décidé par Arezki.

**Impact** : Affichage honnête. Ces produits ne pourront pas être considérés comme sûrs pour un villageois allergique.

**Changement de contrat** : aucun.

---

## 24/11/2026 — D-06 · Import des CSV au premier lancement

**Contexte** : Le catalogue et les villageois sont fournis en CSV ; le site doit les servir depuis une base.

**Positions** : Pôle Web (Arezki). Options envisagées : import automatique au démarrage ; script à lancer à la main ; lecture du CSV à chaque requête.

**Décision** : Au démarrage, si la base est vide, le serveur importe les 896 produits et les 1 000 villageois. `npm run seed` permet de réimporter. Décidé par Arezki.

**Impact** : Aucune étape manuelle sur une nouvelle machine. Les villageois gardent leurs identifiants V-0001 à V-1000.

**Changement de contrat** : aucun.

---

## 24/11/2026 — D-05 · Configuration dans .env

**Contexte** : Le sujet interdit toute configuration en dur.

**Positions** : Pôle Web (Arezki). Options envisagées : variables d'environnement ; valeurs dans le code.

**Décision** : Tout passe par `.env` (port, chemin de la base, chemins des CSV, URL de l'API), lu par `server/src/config.ts`. `.env.example` est commité, `.env` jamais. Décidé par Arezki.

**Impact** : Les chemins sont résolus depuis la racine du dépôt, quel que soit le dossier d'où la commande est lancée.

**Changement de contrat** : aucun.

---

## 24/11/2026 — D-04 · Organisation du code

**Contexte** : Plusieurs parties (serveur, site, tests de bout en bout) dans un même dépôt.

**Positions** : Pôle Web (Arezki). Options envisagées : workspaces npm dans un dépôt ; deux dépôts séparés.

**Décision** : Workspaces npm `server` et `web`, une seule installation. Serveur rangé par responsabilité (`db/`, `routes/`, `services/`, `realtime/`), site par usage (`shop/`, `admin/`, `components/`, `lib/`). Décidé par Arezki.

**Impact** : `npm run dev` lance le serveur et le site ensemble ; chaque lot à venir a déjà son dossier.

**Changement de contrat** : aucun.

---

## 24/11/2026 — D-03 · Base de données : SQLite

**Contexte** : Le sujet exige que le projet tourne sur une autre machine sans modifier le code.

**Positions** : Pôle Web (Arezki). Options envisagées : SQLite ; PostgreSQL via Docker.

**Décision** : SQLite avec `better-sqlite3` : la base est un simple fichier, aucun service à installer. Décidé par Arezki.

**Impact** : Un seul processus écrit à la fois, ce qui suffit ici. Le fichier `.db` est exclu de git.

**Changement de contrat** : aucun.

---

## 24/11/2026 — D-02 · Serveur : Node + Fastify

**Contexte** : Le site a besoin de sa propre API : catalogue, événements, puis panier, commandes et paiement.

**Positions** : Pôle Web (Arezki). Options envisagées : Fastify ; Express ; NestJS.

**Décision** : Fastify : léger, rapide, et `app.inject()` teste les routes sans démarrer de serveur. Décidé par Arezki.

**Impact** : `app.ts` construit l'application, `index.ts` la démarre ; les tests utilisent `app.ts` avec une base en mémoire.

**Changement de contrat** : aucun.

---

## 24/11/2026 — D-01 · Front : React + Vite + TypeScript

**Contexte** : Il fallait choisir le framework du site avant la première page, pour que la CI tourne dès le premier jour.

**Positions** : Pôle Web (Arezki). Options envisagées : React + Vite ; Next.js ; SvelteKit.

**Décision** : React + Vite + TypeScript : React est le plus documenté, Vite démarre en une seconde, TypeScript détecte les erreurs avant l'exécution. Décidé par Arezki.

**Impact** : Pas de rendu côté serveur. Boutique et back-office dans la même application (`web/src/shop/`, `web/src/admin/`).

**Changement de contrat** : aucun.
