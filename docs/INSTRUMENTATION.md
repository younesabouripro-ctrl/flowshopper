# Instrumentation (équipe Web)

## 1. Purposes

1. **Nourrir le service de recommandation** : il apprend des habitudes de navigation et d'achat des villageois (fiches vues, recherches, paniers, commandes) et de leurs réactions aux suggestions (affichées, cliquées, écartées). Le format est fixé par `CONTRACT.md` §4.
2. **Analytics produit** : savoir comment les villageois utilisent la boutique et ses recommandations (fonctionnalités utilisées, découvertes ou jamais utilisées), pour décider quoi améliorer. Ces événements restent côté site et ne sont pas envoyés au service (`CONTRACT.md` §4).

État au 02/12/2026 : les deux parties sont en place, chacune derrière **son propre consentement** (D-26). Rien ne part avant le choix du villageois. Les indicateurs sont affichés dans le back-office (D-28).

## 2. Event catalog

Champs communs à tous les événements : `type`, `session_id` (identifiant aléatoire propre à l'onglet, sans donnée personnelle), `occurred_at` (ISO 8601), `user_id` (`V-0042` si un villageois est connecté, sinon `null`), `simulated` (`true` pour le simulateur de trafic, imposé par le serveur pour ses sessions : `SIMULATOR.md` §3).

| Événement | Déclencheur (fichier) | Champs en plus | Finalité | Consentement requis | Destination |
| --- | --- | --- | --- | --- | --- |
| `product_viewed` | Ouverture d'une fiche produit (`ProductDetailPage.tsx`) | `product_id` | Reco (similaires, intérêt) ; analytics | Personnalisation | Base du site → service |
| `search_performed` | Résultats d'une recherche reçus, page 1 (`CatalogPage.tsx`) | `query`, `result_count` | Reco ; analytics (recherches sans résultat) | Personnalisation | Base du site → service |
| `cart_item_added` | Ajout au panier, ou quantité augmentée (`lib/cart.tsx`) | `product_id`, `quantity`, `source` : `catalog`, `product_page`, `recommendation`, `usual_basket` (`cart` depuis la page panier, voir §4) | Reco (habitudes) ; analytics (d'où viennent les ajouts) | Personnalisation | Base du site → service |
| `cart_item_removed` | Retrait, quantité diminuée ou panier vidé (`lib/cart.tsx`) | `product_id`, `quantity` | Reco ; analytics | Personnalisation | Base du site → service |
| `order_placed` | Commande confirmée par le webhook de paiement, créé par le serveur (`services/payments.ts`), jamais par le navigateur | `order_id`, `lines` | Reco (achats, ruptures) ; ventes du back-office | Aucun (exécution de la commande) ; sans `user_id` vers le service si la personnalisation est refusée (D-32) | Base du site → service, envoyé tout de suite après la confirmation |
| `recommendation_shown` | Bloc de suggestions affiché avec au moins un produit (`RecommendationBlock.tsx`) | `feature`, `product_ids` (ordre affiché) | Reco ; analytics (taux de clic par fonctionnalité) | Personnalisation | Base du site → service |
| `recommendation_clicked` | Clic sur une suggestion | `feature`, `product_id`, `position` (à partir de 1) | Reco ; analytics | Personnalisation | Base du site → service |
| `recommendation_dismissed` | « Pas intéressé » | `feature`, `product_id`, `position` | Reco (ne plus proposer) ; analytics | Personnalisation | Base du site → service |
| `feature_used` | Fonction utilisée : « Tout ajouter au panier » (`usual_basket_add_all`), clic dans « Remplacer par… » (`replace_by`), recherche (`search`), choix d'un rayon (`category_filter`), préférences enregistrées (`preferences_saved`), budget fixé (`budget_set`), produit remplacé par un moins cher dans l'aide au budget (`budget_replace`) | `feature_name` | Analytics produit (fonctions utilisées, découvertes, jamais utilisées) | Statistiques d'usage | Base du site seulement, **jamais** envoyé au service |

Exemple réel (ajout depuis le bloc « N'oubliez pas… ») :

```json
{ "type": "cart_item_added", "session_id": "3f2c9a1e-…", "occurred_at": "2026-12-01T10:15:00.000Z",
  "user_id": "V-0042", "product_id": "FS-0001", "quantity": 1, "source": "recommendation" }
```

Les **préférences déclarées** (régimes, allergies, catégories préférées) ne sont pas des événements : elles sont envoyées au service par `PUT /villagers/{id}/preferences` (`CONTRACT.md` §6), seulement telles que le villageois les a déclarées, jamais déduites (D-25).

Consentement : un événement n'est mis en file que si son consentement est donné (`track()`, `web/src/lib/tracking.ts`) ; tant que le villageois n'a rien choisi, rien n'est gardé. Le serveur vérifie aussi pour un compte connecté (raison : « consentement « personnalisation » absent pour V-0042 », sans garder le contenu de l'événement).

Validation à la réception (`server/src/services/events.ts`) : type connu, `session_id` et `occurred_at` présents, `user_id` au format `V-…`, champs propres à chaque type présents et bien formés (`feature` parmi les 5 du contrat, `position` entière à partir de 1…). Un événement invalide est gardé dans `rejected_events` avec sa raison en clair (ex. « position doit être un entier à partir de 1 »).

## 3. Collection

```mermaid
flowchart LR
  P["Page<br/>track()"] --> Q["File dans le navigateur<br/>lib/events.ts"]
  Q -->|"lot de 20 max, toutes les 5 s<br/>sendBeacon à la fermeture"| A["POST /api/events<br/>202 toujours"]
  A --> DB[("events<br/>forwarded_at = NULL")]
  DB -->|"toutes les 5 s, lots de 100"| F["forwarder.ts"]
  F -->|"POST /events (2 s max)"| R["Service de recommandation"]
```

**Dans le navigateur** (`web/src/lib/events.ts`, D-08) :

- `track()` ne fait que mettre l'événement en file, et seulement avec le consentement correspondant : aucun appel réseau pendant la navigation. Un consentement retiré retire aussi de la file les événements concernés.
- Envoi d'un lot toutes les 5 s, ou tout de suite dès que 20 événements attendent.
- Quand la page est fermée ou masquée (`pagehide`, `visibilitychange`), le reste de la file part avec `navigator.sendBeacon` ; si le navigateur le refuse, avec `fetch(…, { keepalive: true })`. Le test e2e « la vue d'un produit est enregistrée même si la page est fermée juste après » le vérifie.
- En cas d'échec réseau ou d'erreur 5xx, le lot est remis en tête de file et renvoyé au prochain tour. Un lot refusé (4xx) n'est pas renvoyé en boucle.
- La file garde 500 événements au plus : au-delà, les plus anciens sont abandonnés, pour ne jamais encombrer la mémoire d'un vieux téléphone.

**Dans l'API** : `POST /api/events` accepte jusqu'à 100 événements. Le `user_id` vient de la session (cookie, envoyé aussi par `sendBeacon`) quand il y en a une : une page ouverte directement envoie ses premiers événements avant de savoir qui est connecté, et le navigateur ne peut pas se faire passer pour un autre villageois. L'API enregistre les valides et répond toujours 202 avec `{ accepted, rejected: [{ index, reason }] }` (D-09).

**Vers le service** (`server/src/services/forwarder.ts`, D-23) : toutes les 5 s (`RECO_EVENTS_INTERVAL_MS`), les événements en attente (jamais les `feature_used`, et seulement ceux des visiteurs ou des comptes qui acceptent la personnalisation) partent par lots de 100 vers `POST /events`, avec seulement les champs du contrat ; un `user_id` qui n'est pas un villageois (`S-…`) devient `null`. Une réponse 202 marque le lot envoyé (`forwarded_at`) ; les événements rejetés par le service gardent sa raison (`forward_error`). Les préférences modifiées partent au même tour.

## 4. Failure behavior

| Panne | Ce que voit le villageois | Ce qui arrive aux données |
| --- | --- | --- |
| L'API du site ne répond plus | Rien : `track()` ne bloque jamais la page | Les événements restent dans la file du navigateur (500 au plus) et repartent quand l'API revient ; perdus si l'onglet est fermé pendant la panne |
| Le service de recommandation est arrêté, lent ou renvoie une erreur | Les blocs de suggestions n'apparaissent pas ; tout le reste marche (testé en e2e) | Les événements restent en base (`forwarded_at` vide). Les essais s'espacent : 10 s, 20 s, 40 s, puis 1 min au plus, puis reprennent au rythme normal dès que le service répond. Rien n'est perdu |
| Le service rejette un lot entier (400) | Rien | Le lot est marqué avec la raison, pour ne pas le renvoyer en boucle ; visible dans la vue « Flux de données » du back-office |
| Le service rejette certains événements | Rien | Les autres sont acceptés ; les rejetés gardent la raison du service |
| Le service est en `warming_up` au démarrage | Pas de suggestions pendant ce temps | Les événements attendent et partent ensuite |

Limite connue : la source `cart` (quantité augmentée depuis la page panier) n'est pas dans le contrat, donc le service rejette ces événements. Proposition faite à l'équipe AI d'ajouter `cart` au contrat (D-23).

Contrôle rapide en développement : `GET /api/events/stats` donne le nombre d'événements reçus par type, rejetés, envoyés, en attente, et les dernières raisons de rejet.

## 5. Indicators

En place dans le back-office (`/equipe`, D-28). Les vues « Flux de données » et « Recommandations et usage » excluent par défaut les sessions simulées (`simulated = 1`), avec une case pour les inclure. Calcul de chaque indicateur (`server/src/services/admin.ts`) :

| Vue | Indicateur | Calcul | Lecture |
| --- | --- | --- | --- |
| Ventes et stock | Meilleures et pires ventes | Somme des `quantity` de `order_lines` par produit, sur 30 jours, 90 jours ou tout l'historique, comptés à partir du dernier jour de l'historique ; pires ventes parmi les produits en stock | Les pires ventes en stock sont des candidats aux suggestions ou au retrait |
| | Stock et alertes | `products.stock`, alerte à 5 unités ou moins | À commander avant la rupture |
| | Ruptures signalées au service | Produits à 0, avec la date de `PUT /stock/{id}` (table `stock_reports`) | Vérifier que le service ne les propose plus |
| Données d'un villageois | Ce que reçoit le service | Pour un villageois pseudonymisé : ses commandes, ses événements (`events` où `user_id` = lui), ses préférences déclarées, ses consentements | Ce que le service sait de lui, rien de plus |
| Flux de données | Envoyés, rejetés, en échec | `events` avec `forwarded_at` renseigné ; `rejected_events` (refusés par le site) et `forward_error` (refusés par le service) avec leur raison ; en attente = `forwarded_at` vide | Un pic de rejets montre un écart au contrat à corriger |
| Recommandations et usage | Affichées, cliquées, ajoutées, écartées, par fonctionnalité | Comptes de `recommendation_shown` (× nombre de produits), `recommendation_clicked`, `cart_item_added` avec `source = recommendation`, `recommendation_dismissed`, groupés par `feature` | Taux de clic = cliquées ÷ produits affichés ; un fort taux d'écart signale des suggestions à revoir |
| | Fonctionnalités utilisées, découvertes, jamais utilisées | Événements `feature_used` groupés par `feature_name` : nombre de sessions qui l'utilisent ; première utilisation d'un compte = découverte ; une fonction à 0 = jamais utilisée | Une fonction jamais utilisée est soit inutile, soit mal placée |

## 6. Decisions from data

Données utilisées : nos propres sessions avec le **vrai** service de l'équipe AI (05 et 06/12/2026), lues dans le back-office et en interrogeant le service. Ce ne sont pas encore des sessions d'utilisateurs extérieurs : c'est la prochaine étape.

| Ce que les données ont montré | Chiffre | Décision |
| --- | --- | --- |
| La vue « Flux de données » et l'alerte « événements refusés » montrent des ajouts au panier rejetés par le service : « Champ source manquant ou invalide pour `cart_item_added` » | 43 événements refusés, tous avec la source `cart` (quantité augmentée depuis la page panier) | Ne pas maquiller la source en `catalog` (le service apprendrait sur une donnée fausse). Demande envoyée à l'équipe AI le 06/12/2026 d'accepter `cart` dans le contrat (D-23). En attendant, ces événements restent en base avec la raison du rejet |
| « Vous aimerez aussi » n'apparaît pas sur certaines fiches du rayon Bébé : le service répond, mais avec une liste vide | `similar` pour FS-0837 (Baby cereal) : 0 produit ; pour FS-0001 (boulangerie) : 2 produits avec leur raison | Garder la règle actuelle : pas de bloc plutôt qu'un bloc vide ou des produits sans rapport. Signalé à l'équipe AI (rayon Bébé, peu de produits proches). Pour la démonstration, montrer une fiche d'un rayon bien fourni |
| Temps de réponse du vrai service, mesuré directement | Médiane 2 à 23 ms, maximum 68 ms (ARCHITECTURE.md §6) | Garder l'attente maximale de 800 ms côté boutique : très au-dessus du besoin, elle ne coupe que les vraies pannes |
