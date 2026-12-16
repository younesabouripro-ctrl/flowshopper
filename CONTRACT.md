# CONTRACT — Flowshopper

Contrat d'interface entre l'équipe Web (site) et l'équipe AI (service de recommandation).
Toute modification passe par une entrée de `DECISIONS.md` et une nouvelle version ci-dessous.

## 1. Version

**0.1.0 — brouillon du 30/11/2026**, proposé par Arezki (Web) à partir de `src/recommend.py` (Ahmed).
À valider par toute l'équipe ; les points marqués **[À valider]** sont des propositions.

## 2. Changelog

| Version | Date | Changement | Décision |
| --- | --- | --- | --- |
| 0.1.0 | 30/11/2026 | Premier brouillon : API de recommandation, événements, données des villageois, temps réel, mocks | À créer après validation |
| 0.1.0 (proposition) | 04/12/2026 | §3 : profils du simulateur de trafic | D-30, à valider |
| 0.1.0 | 04/12/2026 | §7 : WebSocket natif, canaux `hello` et `backoffice:updated` (section Web) | D-31 |
| 0.1.0 | 04/12/2026 | §7 : canal `alert:changed`, alertes du back-office (section Web) | D-33 |
| 0.1.0 | 05/12/2026 | §7 : canal `cart:updated`, panier partagé (section Web) | D-35 |
| 0.1.0 (proposition) | 04/12/2026 | §4 : `order_placed` envoyé sans `user_id` quand la personnalisation est refusée ; §7 : canal `payment:updated` (section Web) | D-32, à valider |

## 3. User profiles

Profils retenus pour concevoir le site et les recommandations **[À valider : le sujet en demande au moins deux]** :

| Profil | Besoin | Conséquence pour le site | Conséquence pour les recommandations |
| --- | --- | --- | --- |
| Tortimer — se méfie de l'ordinateur | Peu d'étapes, mots simples, savoir pourquoi | Peu de suggestions à la fois, raison toujours visible, bouton « Pas intéressé » | `reason` courte, en français courant, sans jargon ; `k` réduit (3) |
| Blathers — voit très mal, lecteur d'écran | Texte lisible, structure claire | Raison lue par le lecteur d'écran avec le produit, listes annoncées | `reason` compréhensible seule, sans dépendre d'une image ou d'une couleur |
| Gulliver — oublie tout | Retrouver ses produits habituels | « Don't forget… » à l'ouverture de la boutique, ajout en un clic | `buy_again` prioritaire, raison qui rappelle la régularité d'achat |

### Profils du simulateur de trafic **[Proposé par le Web le 04/12/2026, à valider]**

Le simulateur (`npm run simulate`, `docs/SIMULATOR.md`) joue des villageois de l'historique avec ces profils ; tous ses événements portent `"simulated": true`.

| Profil | Part | Connecté | Comportement |
| --- | --- | --- | --- |
| Habitué (Gulliver) | 35 % | Oui | `buy_again`, `picked_for_you`, `usual` (« Tout ajouter ») ; clique et ajoute souvent |
| Explorateur | 25 % | Oui | Rayons, fiches, `similar`, recherches, quelques ajouts |
| Pressé (Tortimer) | 25 % | Oui | Écarte 1 ou 2 suggestions, une recherche, un ajout |
| Visiteur | 15 % | Non | `popular`, quelques fiches |

Consentements tirés par session : 60 % tout, 20 % personnalisation seulement, 20 % rien (aucun événement).

## 4. Events sent by the site

### Envoi

Le site envoie les événements **par lots** au service de recommandation (en plus de son propre stockage) :

```http
POST /events
Content-Type: application/json

{ "events": [ <événement>, ... ] }       // 100 événements maximum par lot
```

Réponse attendue : `202 { "accepted": <n>, "rejected": [ { "index": <i>, "reason": "<texte>" } ] }`.
Un événement rejeté n'est pas renvoyé ; il apparaît dans la vue « Flux de données » du back-office.

### Champs communs

| Champ | Type | Obligatoire | Description |
| --- | --- | --- | --- |
| `type` | texte | oui | Nom de l'événement (tableau ci-dessous) |
| `session_id` | texte | oui | Session anonyme de l'onglet |
| `occurred_at` | date ISO 8601 | oui | Moment où l'action a eu lieu |
| `user_id` | texte ou `null` | non | `V-0042` si le villageois est connecté |
| `simulated` | booléen | non | `true` pour le simulateur de trafic |

### Catalogue des événements

| `type` | Déclencheur | Champs en plus | Consentement requis |
| --- | --- | --- | --- |
| `product_viewed` | Ouverture d'une fiche produit | `product_id` | Personnalisation |
| `search_performed` | Recherche validée | `query`, `result_count` | Personnalisation |
| `cart_item_added` | Ajout au panier | `product_id`, `quantity`, `source` (`catalog`, `product_page`, `recommendation`, `usual_basket`) | Personnalisation |
| `cart_item_removed` | Retrait du panier | `product_id`, `quantity` | Personnalisation |
| `order_placed` | Commande confirmée (webhook de paiement reçu) | `order_id`, `lines` : `[{ "product_id", "quantity" }]` | Aucun (exécution de la commande) |
| `recommendation_shown` | Bloc de recos affiché | `feature`, `product_ids` (dans l'ordre affiché) | Personnalisation |
| `recommendation_clicked` | Clic sur une reco | `feature`, `product_id`, `position` | Personnalisation |
| `recommendation_dismissed` | « Pas intéressé » | `feature`, `product_id`, `position` | Personnalisation |

Exemple :

```json
{ "type": "recommendation_clicked", "session_id": "3f2c…", "occurred_at": "2026-11-30T10:15:00Z",
  "user_id": "V-0042", "feature": "buy_again", "product_id": "FS-0001", "position": 2, "simulated": false }
```

Sans consentement à la personnalisation, seuls les événements « Aucun » sont envoyés, et **sans `user_id`** : `order_placed` dit quels produits se vendent, sans dire qui les a achetés **[À valider : D-32]**. Les événements d'analytics produit (fonctions utilisées) restent côté site et ne sont pas envoyés au service.

## 5. Recommendation API

Service HTTP local de l'équipe AI. Adresse configurée côté site par `RECO_API_URL` **[À valider : `http://localhost:8000`]**.

### Une seule forme de réponse pour toutes les features

```http
GET /recommendations/{feature}?user_id=V-0042&k=5
```

```json
{
  "feature": "buy_again",
  "user_id": "V-0042",
  "items": [
    { "product_id": "FS-0001", "name": "Coral Bay Gourmet Baguette 1 piece", "score": 0.912,
      "reason": "Présent dans 8 de vos 10 commandes." }
  ]
}
```

| Champ | Description |
| --- | --- |
| `items` | De 0 à `k` produits, **du plus recommandé au moins recommandé**. Liste vide = rien à proposer (pas une erreur) |
| `product_id` | Identifiant du catalogue ; le site affiche prix, stock et visuel depuis son propre catalogue |
| `name` | Nom du produit (aide au débogage ; le site ne s'en sert pas pour l'affichage) |
| `score` | Entre 0 et 1, 3 décimales ; jamais affiché au villageois |
| `reason` | **Phrase affichée telle quelle au villageois**, en français, 120 caractères maximum |

Garanties du service, pour toutes les features :

- aucun produit contenant un allergène déclaré ; un produit aux allergènes non renseignés n'est jamais proposé à un villageois qui a déclaré une allergie (D-07) ;
- les régimes déclarés (vegan, végétarien, sans gluten) sont respectés pour les rayons alimentaires ;
- aucun produit en rupture de stock (voir « Stock » en section 6) **[À valider]** ;
- aucune déduction de santé : seuls les régimes et allergènes déclarés sont utilisés.

### Features

| `feature` | Affichage sur le site | Paramètres | Statut |
| --- | --- | --- | --- |
| `popular` | « Populaire sur l'île » | `k`, `category` (facultatif) ; `user_id` facultatif | ✅ `popular()` (Zied) |
| `usual` | « Vos produits habituels » | `user_id`, `k` | ✅ `usual()` (Zied) |
| `buy_again` | « Don't forget… » | `user_id`, `k` | ✅ `buy_again()` (Ahmed) |
| `similar` | « Vous aimerez aussi… » ; « Remplacer par… » si `mode=replace` | `product_id`, `k`, `user_id` (facultatif, pour le filtre allergènes), `mode` (`similar` ou `replace`) | ✅ `similar()` (Younes) |
| `picked_for_you` | « Sélectionnés pour vous » | `user_id`, `k` | ✅ `picked_for_you()` (Ahmed) |
| `cold_start` | « Pour bien commencer » | `user_id`, `k` | ✅ `cold_start()` (Zied) |

### Recherche réordonnée

```http
POST /search/rerank
{ "user_id": "V-0042", "product_ids": ["FS-0001", "FS-0420", "FS-0007"] }
```

Réponse : `200 { "product_ids": ["FS-0420", "FS-0001", "FS-0007"] }`, les mêmes identifiants, du plus probable au moins probable pour ce villageois. Sans `user_id`, l'ordre reçu est renvoyé tel quel.

Statut : ✅ `rerank()` (Zied, D-42). Ce qu'il a déjà acheté d'abord, puis le populaire ; sans commande, le populaire. Les produits contraires à ses allergènes ou régimes, et les ruptures, passent à la fin, sans être retirés.

### Erreurs

Toujours au même format, avec un code stable et une raison lisible :

```json
{ "error": { "code": "no_history", "message": "Aucun historique d'achat pour V-1001." } }
```

| HTTP | `code` | Quand | Ce que fait le site |
| --- | --- | --- | --- |
| 404 | `no_history` | Villageois sans commande (nouveau ou inconnu) | Demande `cold_start` à la place |
| 404 | `unknown_product` | `product_id` absent du catalogue | Masque le bloc |
| 400 | `invalid_parameter` | Paramètre manquant ou invalide (`k` hors 1–20…) | Masque le bloc, journalise |
| 503 | `warming_up` | Modèles en cours d'entraînement (premier appel) | Masque le bloc, réessaie plus tard |
| 500 | `internal_error` | Erreur imprévue | Masque le bloc, journalise |

### Temps de réponse et disponibilité

- Le site attend **au plus 800 ms** **[À valider]**, puis affiche la page sans le bloc : **la boutique marche toujours sans le service**.
- Objectif du service : **moins de 300 ms** par appel une fois démarré **[À valider]**.
- Les modèles d'Ahmed s'entraînent au premier appel : le service les prépare **au démarrage** et répond `warming_up` en attendant.
- `GET /health` → `200 { "status": "ok" }` ou `503 { "status": "warming_up" }`.

## 6. Villager data

| Donnée | Format | Sens |
| --- | --- | --- |
| Identifiant | `V-0001` à `V-1000` (historique) ; `V-1001`… (nouveaux villageois, attribués par le site) ; `S-0001`… (équipe de Nook, jamais envoyée au service) | Identique dans les deux équipes |
| Préférences déclarées | `declared_diets` : `vegan`, `vegetarian`, `gluten_free` · `declared_allergens` : codes du catalogue (`milk`, `nuts`, `gluten`…) · `favorite_categories` : noms de sous-catégories (`Bakery`, `Dairy & Eggs`…) | Seul ce que le villageois déclare ; jamais déduit |

Échanges **[À valider]** :

```http
PUT /villagers/V-0042/preferences
{ "declared_diets": ["vegetarian"], "declared_allergens": ["nuts"], "favorite_categories": ["Bakery"] }
```
→ `204`. Remplace les préférences issues de `flowshopper_users.csv` pour ce villageois. Un nouveau villageois est créé par son premier appel.

```http
PUT /stock/FS-0001
{ "stock": 0 }
```
→ `204`. Envoyé par le site à chaque changement de stock (commande payée, réapprovisionnement). Un produit à `0` n'est plus recommandé.

```http
DELETE /villagers/V-0042
```
→ `204`. Droit à l'effacement : le service supprime les préférences et les événements de ce villageois. **[À valider : sort de son historique de commandes fourni.]**

## 7. Real-time messages

Messages envoyés par le serveur du site aux navigateurs, en **WebSocket** sur `/ws` (même adresse que le site ; le cookie de session identifie le compte). Le service de recommandation n'y participe pas. Chaque message est un objet JSON `{ "type": canal, "data": contenu }`.

| Canal | Contenu | Destinataires | Quand |
| --- | --- | --- | --- |
| `hello` | `{ "account": { "id": "V-0042", "role": "villager" } }` ou `{ "account": null }` | La connexion qui vient de s'ouvrir | À l'ouverture |
| `stock:updated` | `{ "product_id": "FS-0001", "stock": 12 }` | Tous | Stock changé (paiement confirmé) |
| `order:confirmed` | `{ "order_id": "O-024836" }` | Le villageois concerné | Webhook de paiement reçu |
| `payment:updated` | `{ "payment_id": "P-3f9c0a1b2d4e", "status": "paid", "order_id": "O-024836" }` (`status` : `pending`, `paid`, `cancelled`, `failed`, `refunded`, `refund_failed`) | Le villageois concerné | Webhook de paiement reçu (confirmé, refusé, expiré, remboursé) |
| `recommendations:stale` | `{ "features": ["buy_again", "usual"] }` | Le villageois concerné (tous ses onglets) | Préférences ou consentements modifiés, commande |
| `backoffice:updated` | `{ "views": ["flow", "recommendations"], "at": "2026-12-04T14:00:00Z" }` | L'équipe de Nook | Événements reçus ou envoyés, rupture signalée ; au plus un message toutes les 2 s |
| `cart:updated` | `{ "by": "V-0043", "change": "items" }` (`change` : `items`, `members`, `paid`, `closed`) | Les membres d'un panier partagé (créateur et invités) | Panier partagé modifié, rejoint ou quitté, payé, ou partage arrêté (D-35) |
| `alert:changed` | `{ "id": 12, "change": "new", "severity": "critical", "title": "Rupture : Ketchup 500 g" }` (`change` : `new`, `updated`, `resolved`) | L'équipe de Nook ; le gérant seul pour les alertes sur le service et le flux de données | Alerte du back-office ouverte, aggravée, mise à jour ou réglée (D-33) |

**Reconnexion** : le navigateur rouvre la connexion tout seul après une coupure, en attendant 1 s, 2 s, 4 s… jusqu'à 30 s (avec un peu de hasard), et tout de suite quand le réseau revient. Après une coupure, il recharge ce qu'il affiche (stock, suggestions, vue du back-office), car des messages ont pu être manqués. Le serveur envoie un ping toutes les 25 s pour garder la connexion ouverte.

**Modifié le 04/12/2026 (D-31, Web)** : WebSocket natif au lieu de Socket.IO (une dépendance de moins, reconnexion écrite et testée par nous) ; canaux `hello` et `backoffice:updated` ajoutés. Section propre au Web : aucun impact pour l'équipe AI.

## 8. Mocks

| Mock | Emplacement | Responsable | Alignement avec ce contrat |
| --- | --- | --- | --- |
| API de recommandation (pour le Web) | `mocks/reco-api/` (`npm run mock:reco`) | Zied | Toutes les routes des sections 4, 5 et 6 sur les vrais CSV, chaque erreur, et des scénarios de panne (`slow` > 800 ms, `warming_up`, `internal_error`, `empty`). En-tête `X-Contract-Version` ; `npm run test:mock` vérifie le contrat route par route dans la CI Web |
| Événements du site (pour l'AI) | `mocks/site-events/` | Younes **[À valider]** | Lots d'exemples de la section 4, dont des événements invalides |

À chaque nouvelle version du contrat, les deux mocks sont mis à jour **dans la même pull request**.

---

### Questions à trancher au point d'équipe

1. Adresse et port du service (`http://localhost:8000` ?) et framework (FastAPI ?).
2. Le service filtre-t-il les ruptures de stock (proposé) ou le site les retire-t-il ?
3. Effacement : que fait-on de l'historique fourni d'un villageois qui demande l'effacement ?
4. `similar` + `mode=replace` : une seule route pour « Vous aimerez aussi » et « Remplacer par », d'accord ?
5. Profils retenus (section 3) : on garde Tortimer, Blathers et Gulliver ?
