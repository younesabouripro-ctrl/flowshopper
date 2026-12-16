# Feature 2 — Buy it again

## Protocole
Protocole commun (`src/evaluation.py`, D-15), mode « repeat » : la dernière commande de chaque
villageois est le test, les produits pertinents sont ceux qu'il avait déjà achetés. K = 5.
Le modèle est entraîné sur l'avant-dernière commande (features calculées uniquement sur les
commandes d'avant). Reproduire : `python -m src.buy_again.evaluate`.

## Résultats (985 villageois évalués)
| | P@5 | R@5 | NDCG@5 | ± NDCG@5 | Couverture |
|:--|--:|--:|--:|--:|--:|
| Baseline (habituels) | 0.7557 | 0.2558 | 0.7710 | 0.0082 | 0.5982 |
| Régression logistique | 0.7706 | 0.2609 | 0.7844 | 0.0083 | 0.5513 |
| Gradient boosting | 0.8148 | 0.2884 | 0.8283 | 0.0070 | 0.6417 |

## Choix
Gradient boosting retenu. Son gain de NDCG@5 sur la baseline (+0,057) vaut environ 7 fois
l'erreur standard : il est réel. Il combine fréquence et récence (« en retard sur son rythme
habituel »), ce que la baseline et le modèle linéaire ne font pas. La régression logistique
ne se distingue pas de la baseline (+0,013, sous 2 erreurs standard).

## Seuil de confiance
Choisi sur une validation (modèle entraîné sur l'antépénultième commande, mesuré sur
l'avant-dernière), jamais sur le test.

| seuil | précision des suggestions affichées | villageois avec au moins 1 suggestion | suggestions par villageois |
|--:|--:|--:|--:|
| 0.1 | 0.810 | 99,9 % | 4.99 |
| 0.3 | 0.815 | 99,7 % | 4.94 |
| 0.5 | 0.831 | 99,0 % | 4.77 |
| 0.6 | 0.843 | 97,6 % | 4.61 |

Seuil retenu : **0,5**. Il gagne 2 points de précision par rapport à 0,1, tout en gardant au
moins une suggestion pour 99 % des villageois. Au-delà, on prive trop de villageois de
suggestions pour un gain faible. Sous le seuil, la liste est plus courte, voire vide :
mieux vaut ne rien suggérer que suggérer à tort.

## En production (`src/recommend.py`)
Raison affichée (« Vous l'achetez environ tous les 7 jours, dernier achat il y a 9 jours »
ou « Présent dans 20 de vos 23 commandes »), filtre allergènes et régimes déclarés
(allergènes non renseignés = non sûr, D-07), produits en rupture exclus.
