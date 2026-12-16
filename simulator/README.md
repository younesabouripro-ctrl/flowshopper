# Simulateur de trafic Python (côté IA)

> Complément du simulateur du site, décrit dans [`docs/SIMULATOR.md`](../docs/SIMULATOR.md) (`npm run simulate`, D-30). Ce script Python produit les mêmes types d'événements du contrat §4 ; il peut les écrire dans un fichier (`--out`) pour développer le service de recommandation sans le site, ou les envoyer au site comme de vrais villageois (`--site`).

## 1. Purpose

Faire vivre la boutique pendant la démonstration et remplir le back-office : des villageois simulés consultent des produits, cherchent, ajoutent au panier et réagissent aux suggestions, comme le feraient de vrais villageois. Le simulateur sert aussi à éprouver la chaîne complète (site, lots d'événements, service de recommandation) et à fabriquer des événements invalides pour la vue « Flux de données » du back-office.

Code : `simulator/simulate.py` (bibliothèque standard Python uniquement, rien à installer). Responsable : Younes.

## 2. Profiles

Quatre profils, tirés des profils de conception de `CONTRACT.md` §3. Chaque visite en reçoit un au hasard (poids entre parenthèses) et un villageois de l'historique fourni (`V-0001` à `V-1000`), tiré dans un petit groupe fixé au lancement (30 par défaut, `--villagers`).

| Profil | Poids | Comportement |
| --- | --- | --- |
| Tortimer | 30 % | 2 à 4 pages ; clique rarement une suggestion (15 %), la rejette souvent (35 %) ; n'ajoute que 40 % de ce qu'il clique |
| Gulliver | 25 % | 2 à 3 pages ; refait son panier habituel (3 à 8 produits qu'il a déjà achetés, source `usual_basket`) ; clique une suggestion une fois sur deux |
| Resetti | 20 % | Aucune page : regarde un seul bloc de suggestions à l'accueil, clique (60 %) et ajoute, puis part |
| Villageois explorateur | 25 % | 6 à 12 pages, cherche beaucoup (60 %), clique 35 % des suggestions |

Sur chaque page produit, un bloc « Vous aimerez aussi » (`similar`) s'affiche 6 fois sur 10. À l'accueil, un villageois avec historique voit `buy_again` et `picked_for_you`, un villageois sans historique voit `cold_start`. Les suggestions viennent du service de recommandation s'il répond (`--reco-url` ou `RECO_API_URL`, 0,8 s d'attente comme le site) ; sinon, comme le site, le simulateur se rabat sur les produits les plus populaires. Les clics visent surtout le haut de la liste.

## 3. Marking simulated traffic

Chaque événement porte `"simulated": true` (champ prévu dans `CONTRACT.md` §4 et enregistré par le site dans `events.simulated`). Le back-office peut donc les exclure, et aucune décision produit n'est tirée de ces sessions (`INSTRUMENTATION.md` §6).

Types d'événements émis : `product_viewed`, `search_performed`, `cart_item_added` (sources `recommendation`, `usual_basket`, `product_page`), `cart_item_removed`, `recommendation_shown`, `recommendation_clicked`, `recommendation_dismissed`. `order_placed` n'est émis qu'avec `--include-orders` : dans le vrai parcours, c'est le site qui l'émet après le webhook de paiement, donc le simulateur ne le fait pas par défaut.

Avec `--invalid-rate 0.1`, 10 % des événements sont volontairement abîmés (type inconnu, date illisible, `session_id` absent, `product_id` du mauvais type) pour remplir les événements rejetés du back-office.

## 4. Launch

Depuis la racine du dépôt :

```bash
# écrire 50 visites dans un fichier, sans toucher au site
python -m simulator.simulate --sessions 50 --seed 1 --out events.jsonl

# jouer 200 visites sur le site, comme de vrais villageois (connexion, consentements, lots de 100 au plus)
python -m simulator.simulate --sessions 200 --site http://localhost:3001

# avec le service de recommandation, et 5 % d'événements invalides
python -m simulator.simulate --sessions 100 --reco-url http://localhost:8000 --invalid-rate 0.05 --site http://localhost:3001
```

Avec `--site`, pour chaque villageois simulé, le simulateur fait ce que ferait son navigateur : connexion (`POST /api/auth/login`, ou `POST /api/auth/choose-pin` à la première connexion d'un villageois de l'historique), consentements (`PUT /api/me/consents`, personnalisation et analytics acceptés), puis envoi de ses événements avec son cookie de session (`POST /api/events`). Le PIN est dérivé de l'identifiant, jamais « facile ». Un villageois qui ne peut pas se connecter (PIN déjà choisi par quelqu'un d'autre) est ignoré et compté dans le résumé. `--post URL` envoie au contraire un lot brut, sans connexion : le site le rejette sans consentement.

| Option | Rôle |
| --- | --- |
| `--sessions N` | Nombre de visites (20 par défaut) |
| `--seed N` | Même graine, mêmes visites |
| `--profiles ...` | Limiter à certains profils (`tortimer gulliver resetti explorer`) |
| `--out FICHIER` | Écrit une ligne JSON par événement |
| `--site URL` | Joue les visites sur le site (connexion, consentements, lots) ; affiche villageois prêts ou ignorés, événements acceptés et rejetés |
| `--post URL` | Envoie un lot brut `{"events": [...]}` sans connexion (le site exige alors une session et les consentements) |
| `--villagers N` | Nombre de villageois simulés (30 par défaut) : ce sont eux dont le compte est créé ou pris sur le site |
| `--reco-url URL` | Service de recommandation (par défaut `RECO_API_URL`) |
| `--invalid-rate X` | Part d'événements invalides (0 par défaut) |
| `--include-orders` | Émet aussi `order_placed` |
| `--delay-ms N` | Pause entre deux lots (200 par défaut) |

Variables d'environnement : `FLOWSHOPPER_DATA` (dossier des CSV, `data/` par défaut), `RECO_API_URL`, `SIMULATOR_BATCH_KEY` (clé JSON du lot, `events` par défaut). Tests : `python -m pytest tests/test_simulator.py`.

## 5. Known limits

- Les visites sont générées au hasard à partir de probabilités fixées à la main : elles ressemblent à des parcours, pas à de vrais villageois. Les chiffres du back-office issus du simulateur ne servent pas à décider (d'où `simulated`).
- Avec `--site`, les comptes des villageois simulés reçoivent un PIN choisi par le simulateur : ces comptes de l'historique ne sont plus utilisables avec un autre PIN, sauf en supprimant la base locale (`DATABASE_PATH`, `./server/flowshopper.db` par défaut), recréée au lancement suivant. Le site lit l'identifiant dans la session, pas dans l'événement.
- Le simulateur ne passe pas par le paiement : il ne crée pas de vraies commandes, ne décrémente pas le stock et ne déclenche pas de mise à jour en temps réel.
- Le simulateur accepte automatiquement les consentements de ses villageois : il teste la chaîne complète, pas le bandeau RGPD (testé par `e2e/consent.spec.ts`).
- Le format du lot (`{"events": [...]}`) est celui attendu par le simulateur ; si `POST /api/events` change de forme, ajuster `SIMULATOR_BATCH_KEY` ou `post_batches`.
