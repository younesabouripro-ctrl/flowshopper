# Feature 4 — Picked for you

## Protocole
Protocole commun (`src/evaluation.py`, D-15), mode « new » : seuls les produits que le
villageois n'avait jamais achetés sont pertinents (découverte). K = 5.
Reproduire : `python -m src.picked_for_you.evaluate`.

## Résultats (787 villageois évalués)
| | P@5 | R@5 | NDCG@5 | ± NDCG@5 | Couverture |
|:--|--:|--:|--:|--:|--:|
| Baseline (popularité) | 0.0213 | 0.0415 | 0.0354 | 0.0045 | 0.0257 |
| Content-based seul | 0.0142 | 0.0287 | 0.0231 | 0.0035 | 0.3650 |
| Item-kNN | 0.0402 | 0.0800 | 0.0707 | 0.0063 | 0.2009 |
| SVD (50 facteurs) | 0.0399 | 0.0851 | 0.0678 | 0.0059 | 0.3583 |
| **Hybride retenu (0.6 / 0.3 / 0.1)** | 0.0409 | 0.0933 | 0.0728 | 0.0062 | 0.3058 |

## Analyse
- Prédire un produit jamais acheté est bien plus difficile qu'un réachat : les scores sont
  bas pour toutes les méthodes.
- La popularité recommande presque toujours les mêmes produits : 2,6 % du catalogue couvert.
  Ce n'est pas de la découverte.
- Les approches collaboratives font 2 fois mieux que la popularité (NDCG@5 0,07 contre 0,035,
  écart bien au-delà de 2 erreurs standard) et couvrent 20 à 36 % du catalogue.
- Le content-based seul est le plus faible en précision, mais il couvre largement le catalogue.

## Choix : hybride par scores pondérés
Les trois scores (SVD, item-kNN, content-based) sont normalisés entre 0 et 1 par villageois,
puis combinés. Les poids (0,6 / 0,3 / 0,1) sont choisis sur une validation (avant-dernière
commande) parmi toutes les combinaisons d'une grille, jamais sur le test.

Une première version utilisait des poids 0,45 / 0,45 / 0,10 fixés à la main. Elle obtient un
NDCG@5 test légèrement supérieur (0,078), mais l'écart avec les poids validés (0,073) est
inférieur à l'erreur standard : il n'est pas significatif, et ces poids avaient été réglés en
regardant le test. On garde donc les poids choisis proprement sur la validation.

L'hybride est au niveau des meilleures approches collaboratives en précision, avec une meilleure
couverture que l'item-kNN. Le content-based lui sert aussi pour les explications et sera remplacé
par la similarité de la feature 3.

## En production (`src/recommend.py`)
Raison affichée (« Les villageois qui achètent « X » achètent aussi ce produit »), filtre
allergènes et régimes déclarés, produits en rupture et produits déjà achetés exclus.
