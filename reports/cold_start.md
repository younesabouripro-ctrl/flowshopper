# Feature 5 — Cold start (« Pour bien commencer »)

## Question
Que proposer à un villageois qui vient d'arriver, sans commande, ou avec seulement quelques commandes ? Trois signaux sont disponibles, tous **déclarés ou observés, jamais déduits** :
- la popularité sur l'île (villageois différents, comme « Populaire sur l'île ») ;
- les rayons préférés déclarés à l'inscription (`favorite_categories` : 596 villageois sur 1 000 en ont déclaré) ;
- ses premières commandes, dès qu'il en a.

La similarité de contenu entre produits (`src/content_similarity.py`) a aussi été testée.

## Protocole
Le protocole commun (`src/evaluation.py`) évalue des villageois qui ont tout leur historique. Ici, on **simule leur arrivée** :
- Les villageois sont coupés en deux moitiés au hasard (graine 42). Les popularités viennent d'une moitié, l'autre joue les nouveaux villageois, puis on inverse. Personne n'est évalué avec des statistiques qui contiennent ses propres achats.
- Un « nouveau » villageois n'a que ses `m` premières commandes (0, 1, 2, 3, 5, 10). On prédit sa commande suivante, tous produits confondus : déjà achetés ou non.
- Ses allergènes et régimes déclarés sont respectés, comme en production.
- Les réglages (poids des rayons, de l'historique, de la ressemblance) sont choisis sur une moitié et appliqués à l'autre : jamais sur les villageois mesurés.
- Chaque choix est vérifié par une comparaison appariée (chaque villageois comparé à lui-même). Un gain n'est retenu comme réel que s'il dépasse deux erreurs standard.

Recalcul : `python -m src.cold_start.evaluate` (environ 40 s). K = 5.

## Résultats

### Qualité selon le nombre de commandes déjà passées (NDCG@5)
| Approche | 0 commande | 1 commande | 2 commandes | 3 commandes | 5 commandes | 10 commandes |
|:--|--:|--:|--:|--:|--:|--:|
| Baseline : populaire | 0.0580 | 0.1428 | 0.1367 | 0.1397 | 0.1341 | 0.1363 |
| **Rayons préférés d'abord** | **0.0665** | 0.1631 | 0.1477 | 0.1507 | 0.1463 | 0.1576 |
| Rayons préférés, poids choisi sur la validation (×0.5) | 0.0694 | 0.1657 | 0.1538 | 0.1568 | 0.1519 | 0.1593 |
| Historique + rayons préférés d'abord | — | 0.4433 | 0.6210 | 0.6925 | 0.7437 | 0.7720 |
| **Historique, puis populaire** | — | **0.4499** | **0.6310** | **0.7001** | **0.7468** | **0.7734** |
| Historique, puis populaire + ressemblance | — | 0.4499 | 0.6357 | 0.7015 | 0.7488 | 0.7738 |
| Villageois évalués | 1000 | 989 | 965 | 950 | 921 | 825 |

### Nouveau villageois, 0 commande
| Approche | P@5 | R@5 | NDCG@5 | ± NDCG@5 | Couverture |
|:--|--:|--:|--:|--:|--:|
| Baseline : populaire | 0.0520 | 0.0355 | 0.0580 | 0.0039 | 0.0201 |
| **Rayons préférés d'abord** | 0.0584 | 0.0389 | 0.0665 | 0.0040 | 0.0993 |
| Rayons préférés, poids choisi sur la validation | 0.0610 | 0.0413 | 0.0694 | 0.0041 | 0.0647 |

### Comparaisons appariées (NDCG@5)
| Comparaison | Commandes | Villageois | Écart | Erreur standard | Gain réel | Mieux servis | Moins bien |
|:--|--:|--:|--:|--:|:-:|--:|--:|
| Rayons d'abord vs populaire | 0 | 1000 | +0.0085 | 0.0033 | oui | 11.6 % | 6.6 % |
| Rayons d'abord vs populaire, villageois avec rayons déclarés | 0 | 596 | +0.0143 | 0.0055 | oui | 19.5 % | 11.1 % |
| Poids choisi (×0.5) vs rayons d'abord | 0 | 1000 | +0.0029 | 0.0015 | non | 2.7 % | 3.5 % |
| Historique vs rayons d'abord seuls | 1 | 989 | +0.2868 | 0.0090 | oui | 77.4 % | 11.7 % |
| Sans les rayons préférés une fois l'historique là | 1 | 989 | +0.0066 | 0.0032 | oui | 18.5 % | 15.9 % |
| Sans les rayons préférés une fois l'historique là | 3 | 950 | +0.0076 | 0.0021 | oui | 15.2 % | 9.4 % |
| Ressemblance en plus de l'historique | 1 | 989 | +0.0001 | 0.0027 | non | 25.3 % | 24.3 % |
| Ressemblance en plus de l'historique | 3 | 950 | +0.0015 | 0.0020 | non | 17.5 % | 14.3 % |

## Analyse

### Sans commande : les rayons déclarés servent
- Mettre d'abord les produits populaires des rayons préférés déclarés apporte un **gain réel** sur la popularité seule : +0.0085 de NDCG@5 sur tous les villageois, **+0.0143** sur ceux qui ont déclaré des rayons. Pour les autres, la liste est celle de « Populaire sur l'île ».
- Le poids choisi sur la validation (rayons à ×0.5, mélangés aux produits populaires des autres rayons) fait un peu mieux, mais l'écart n'est pas significatif (+0.003, moins de 2 erreurs standard). **« Rayons d'abord » est retenu** : il couvre 50 % de catalogue en plus (9.9 % contre 6.5 %), et le villageois **voit sa déclaration utilisée**. Avec le poids ×0.5, quelqu'un qui déclare aimer « Juices & Smoothies » ne voit aucun jus dans son top 3 : le lait le plus acheté de l'île passe devant. La raison affichée (« au rayon « Juices & Smoothies » que vous aimez ») explique pourquoi chaque produit est là.

### Dès la première commande : l'historique prend le relais
- **Une seule commande** suffit à tripler la qualité : +0.287 de NDCG@5 sur les rayons déclarés, 77 % des villageois mieux servis. À 3 commandes, le cold start atteint 0.70, à 10 commandes 0.77. C'est l'ordre de grandeur de « Vos produits habituels » sur tout l'historique (0.80 dans `reports/trending_usual.md`, sur un autre protocole : à titre indicatif).
- Une fois l'historique là, **garder le bonus des rayons déclarés fait perdre** (-0.007, réel à 1 et à 3 commandes). Les rayons passeraient devant d'anciens achats, qui prédisent mieux ce qui sera racheté. Le bonus est donc **coupé dès la première commande** : les achats d'abord, puis le populaire.
- Le poids de l'historique (×5 ou ×10 selon la moitié) change peu : avec ×10, tout produit déjà acheté passe devant les produits jamais achetés.
- **La ressemblance de contenu n'apporte rien** (+0.0001 à 1 commande, +0.0015 à 3, jamais significatif) : elle n'est pas retenue. Ce qu'un nouveau villageois achète d'abord, ce sont les produits courants, pas des voisins de ce qu'il a déjà pris.

### Quand passer aux autres features
| Commandes | Ce que le site montre |
|:--|:--|
| 0 | `cold_start` (les autres features répondent `no_history`) |
| 1 et plus | `usual` et `buy_again` fonctionnent. `cold_start` reste utilisable et suit l'historique |
| Après redémarrage du service | `picked_for_you` aussi (son modèle est entraîné au démarrage ; avant, il répond `no_history` et le site affiche `cold_start` à la place) |

## Choix
| Situation | Approche retenue | Raison affichée |
|:--|:--|:--|
| Aucune commande | Produits populaires de ses rayons préférés déclarés, puis ceux de l'île | « Acheté par 121 villageois, au rayon « Juices & Smoothies » que vous aimez. » ; sans rayon déclaré : « Un des préférés de l'île : acheté par 470 villageois. » |
| Une commande ou plus | Ce qu'il a acheté (la commande la plus récente compte le plus), puis le populaire | « Dans votre dernière commande. », « Dans 2 de vos 3 dernières commandes. » |

Code : `src/cold_start/scores.py` (les signaux, partagés par l'évaluation et la production), `src/cold_start/evaluate.py`, `src/recommend.py` (`cold_start()`).

## Garanties et performance
- `cold_start` ne répond **jamais** `no_history` : villageois inconnu, nouveau ou effacé (RGPD), il reçoit toujours une liste. C'est le repli des autres features.
- Allergènes déclarés, allergènes non renseignés, régimes et ruptures : mêmes règles que les autres features, vérifiées par les tests communs de `tests/test_recommend.py`. Les préférences envoyées par le site (`PUT /villagers/{id}/preferences`) et ses commandes (`order_placed`, sauf celles du simulateur) sont prises en compte tout de suite.
- Temps de réponse (WSL, après chargement) : 45 ms sans commande, 84 ms avec un historique, pour un objectif inférieur à 300 ms.

## Limites
- Nouveaux villageois **simulés** à partir de l'historique : leurs premières commandes datent de l'ouverture de la boutique, quand tout le monde découvrait le catalogue. Un vrai nouveau venu, plus tard, pourrait se comporter autrement.
- Les rayons préférés déclarés sont ceux du fichier fourni : on ne sait pas s'ils ont été déclarés avant ou après les premières commandes. S'ils ont été déclarés après, leur gain à 0 commande est surestimé.
- La popularité est calculée une fois au démarrage du service : elle ne suit pas les ventes du site en direct.
