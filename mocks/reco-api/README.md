# Mock du service de recommandation

Remplace le service de l'équipe AI pendant que l'équipe Web développe et teste : mêmes routes, mêmes formats de réponse, mêmes codes d'erreur et mêmes garanties que [`CONTRACT.md`](../../CONTRACT.md) (version 0.1.0, sections 4, 5 et 6).

Les recommandations viennent de règles simples appliquées aux vrais CSV (popularité, fréquence d'achat, même rayon). Elles sont plausibles, avec de vrais produits et de vrais villageois, mais elles ne mesurent pas la qualité des modèles.

## Lancer

```bash
npm run mock:reco          # http://localhost:8000, aucune dépendance (Node 20+)
```

Le site appelle le mock comme le vrai service : `RECO_API_URL=http://localhost:8000` dans `.env`.

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `RECO_MOCK_PORT` | Port du mock | `8000` |
| `RECO_MOCK_SCENARIO` | Scénario au démarrage (voir plus bas) | `normal` |
| `RECO_MOCK_SLOW_MS` | Délai du scénario `slow`, en ms | `1500` |
| `RECO_MOCK_WARMUP_MS` | Durée du `warming_up` au démarrage, en ms | `0` |
| `CATALOG_CSV`, `USERS_CSV`, `ORDERS_CSV` | Les mêmes CSV que le site | `./data/…` |

## Routes du contrat

| Route | Comportement du mock |
| --- | --- |
| `GET /health` | `200 {"status":"ok"}`, ou `503 {"status":"warming_up"}` |
| `GET /recommendations/popular` | Produits achetés par le plus de villageois différents ; `category` filtre par rayon ou sous-rayon |
| `GET /recommendations/usual` | Produits les plus souvent commandés par le villageois (« Dans 8 de vos 10 commandes. ») |
| `GET /recommendations/buy_again` | Produits présents dans au moins 30 % de ses commandes, les récents d'abord ; sinon liste vide |
| `GET /recommendations/similar` | Même sous-rayon, hors autres formats du même produit ; prix et Nutri-Score dans la raison ; `mode=replace` |
| `GET /recommendations/picked_for_you` | Produits jamais achetés, populaires dans les rayons où le villageois achète déjà |
| `GET /recommendations/cold_start` | Rayons préférés déclarés d'abord, popularité de l'île ensuite ; marche pour tout identifiant |
| `POST /search/rerank` | Mêmes identifiants, les plus achetés par le villageois d'abord ; ordre reçu sans `user_id` |
| `POST /events` | Valide chaque événement du §4, `202 {accepted, rejected:[{index, reason}]}`, 100 maximum, `text/plain` accepté |
| `PUT /villagers/{id}/preferences` | Remplace les préférences du CSV (régimes `vegan`, `vegetarian`, `gluten_free`) |
| `DELETE /villagers/{id}` | Oublie préférences, événements et historique de ce villageois |
| `PUT /stock/{id}` | Un produit à `0` n'est plus recommandé |

Garanties appliquées à toutes les features : aucun allergène déclaré, aucun produit aux allergènes non renseignés pour un villageois qui a déclaré une allergie, régimes respectés dans les rayons alimentaires, aucun produit en rupture.

Erreurs : `no_history` (villageois sans commande, par exemple `V-1001`), `unknown_product` (`FS-9999`), `invalid_parameter` (`k` hors de 1–20, paramètre manquant, feature inconnue, JSON invalide), `warming_up`, `internal_error`. Toujours au format `{"error":{"code","message"}}`. Le mock ajoute `unknown_route`, qui n'existe pas dans le contrat.

## Scénarios de panne

Pour vérifier que **la boutique marche sans le service** :

| Scénario | Effet |
| --- | --- |
| `normal` | Réponses normales |
| `slow` | Chaque réponse attend `RECO_MOCK_SLOW_MS` (au-delà des 800 ms que le site attend) |
| `warming_up` | `503 warming_up` partout, `/health` compris |
| `internal_error` | `500 internal_error` sur toutes les routes sauf `/health` |
| `empty` | Listes vides (rien à proposer, ce n'est pas une erreur) |

Au démarrage : `RECO_MOCK_SCENARIO=slow npm run mock:reco`. En cours de route (tests e2e) :

```bash
curl -X POST localhost:8000/__mock/scenario -H 'Content-Type: application/json' -d '{"scenario":"slow","slow_ms":2000}'
```

Pour tester un service arrêté, il suffit de ne pas lancer le mock.

## Routes de pilotage (absentes du vrai service)

| Route | Rôle |
| --- | --- |
| `POST /__mock/scenario` | Change le scénario : `{"scenario": "...", "slow_ms": 2000}` |
| `GET /__mock/events` | Événements acceptés et rejetés depuis le démarrage |
| `POST /__mock/reset` | Remet le mock à zéro (scénario, stock, préférences, événements, effacements) |

## Rester aligné sur le contrat

- Chaque réponse porte l'en-tête `X-Contract-Version: 0.1.0`.
- `server.test.mjs` vérifie chaque route, chaque erreur et chaque garantie du contrat (`npm run test:mock`). Ces tests tournent dans la CI Web.
- Toute nouvelle version de `CONTRACT.md` met à jour `CONTRACT_VERSION`, le mock et ses tests **dans la même pull request**.
