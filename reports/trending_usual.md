# Feature 1 — Populaire sur l'île et produits habituels

## Protocole
Protocole commun (`src/evaluation.py`, split provisoire D-15) : la dernière commande de chaque villageois est le test, toutes les commandes d'avant forment l'entraînement. K = 5.

- **Populaire sur l'île** : mode `new`, c'est-à-dire les produits de la commande test que le villageois n'avait jamais achetés (787 villageois évalués). C'est le mode des baselines des features 3 et 4.
- **Vos produits habituels** : mode `repeat`, c'est-à-dire les produits de la commande test qu'il avait déjà achetés (985 villageois évalués).

Les réglages (fenêtre de tendance, nombre de commandes, demi-vie) sont choisis sur une **validation** : l'avant-dernière commande, prédite avec les commandes d'avant. Le test ne sert qu'à mesurer.

En plus de l'erreur standard du protocole, chaque choix est vérifié par une **comparaison appariée**. Chaque villageois est comparé à lui-même d'une approche à l'autre, et un gain n'est retenu comme réel que s'il dépasse deux erreurs standard appariées.

Recalcul : `python -m src.trending.evaluate` (environ 15 s).

## Résultats

### Populaire sur l'île
| | P@5 | R@5 | NDCG@5 | ± NDCG@5 | Couverture |
|:--|--:|--:|--:|--:|--:|
| Baseline : quantités vendues | 0.0165 | 0.0248 | 0.0234 | 0.0036 | 0.0201 |
| Nombre de commandes | 0.0168 | 0.0251 | 0.0237 | 0.0036 | 0.0201 |
| **Villageois différents** | 0.0213 | 0.0415 | 0.0354 | 0.0045 | 0.0257 |
| Villageois différents, 91 derniers jours (tendance) | 0.0163 | 0.0287 | 0.0261 | 0.0039 | 0.0234 |
| Villageois différents, dans ses rayons (contexte) | 0.0213 | 0.0422 | 0.0375 | 0.0048 | 0.0826 |

### Vos produits habituels
| | P@5 | R@5 | NDCG@5 | ± NDCG@5 | Couverture |
|:--|--:|--:|--:|--:|--:|
| Baseline : fréquence depuis toujours | 0.7653 | 0.2613 | 0.7826 | 0.0081 | 0.5692 |
| Fréquence sur les 10 dernières commandes | 0.7876 | 0.2692 | 0.8022 | 0.0081 | 0.5491 |
| **Fréquence avec demi-vie de 5 commandes** | 0.7890 | 0.2695 | 0.8040 | 0.0080 | 0.5725 |

### Comparaisons appariées (NDCG@5)
| Comparaison | Écart | Erreur standard | Gain réel | Villageois mieux servis | Moins bien servis |
|:--|--:|--:|:-:|--:|--:|
| Villageois différents vs quantités vendues | +0.0121 | 0.0037 | oui | 6.4 % | 4.2 % |
| Contexte (rayons) vs villageois différents | +0.0020 | 0.0036 | non | 6.6 % | 3.8 % |
| Demi-vie vs fréquence depuis toujours | +0.0215 | 0.0034 | oui | 26.4 % | 16.8 % |
| Demi-vie vs 10 dernières commandes | +0.0018 | 0.0029 | non | 19.6 % | 19.2 % |

## Analyse

### « Populaire » : beaucoup d'achats, ou beaucoup de villageois ?
- **Beaucoup de villageois différents.** Compter les quantités ou les commandes favorise les produits qu'une poignée de gros acheteurs prennent à chaque fois, ce qui ne dit rien des autres villageois. Compter les acheteurs distincts apporte un gain réel (+0.012 de NDCG@5, plus de 3 erreurs standard).
- **La tendance récente fait moins bien.** Même la plus longue fenêtre testée (91 jours, choisie sur la validation) perd face à l'année entière. Les achats d'épicerie sont stables : sur un trimestre, il y a moins de données et plus de bruit, sans gain de fraîcheur.
- **La popularité dans les rayons du villageois** n'apporte pas de gain réel sur la précision (+0.002, inférieur à l'erreur standard), même si elle couvre 3 fois plus de catalogue (8.3 % contre 2.6 %). Elle est surtout **personnalisée** : elle exigerait le consentement à la personnalisation, alors que « Populaire sur l'île » doit rester la liste proposée à un villageois qui l'a refusée (sujet, RGPD). Elle n'est donc pas retenue ici. L'idée sert au cold start (feature 5), à partir des rayons préférés **déclarés**.

### « Habituel » : souvent depuis toujours, ou souvent ces derniers temps ?
- **Les deux, avec plus de poids pour le récent.** Une commande vieille de 5 commandes compte moitié moins que la dernière (5 commandes font environ 10 semaines, pour une commande toutes les deux semaines en médiane). Le gain sur la fréquence depuis toujours est réel : +0.0215 de NDCG@5, plus de 6 erreurs standard. Un villageois sur quatre est mieux servi.
- Pour reprendre la question du sujet : un produit acheté 10 fois l'an dernier, puis plus du tout (vieux de 25 commandes ou plus), pèse moins de 0.3. Un produit acheté 3 fois le mois dernier pèse environ 2.6. **Le second est plus « habituel ».** Les goûts changent, et la liste suit le villageois.
- La demi-vie fait jeu égal avec « les 10 dernières commandes » (écart non significatif). Elle est retenue parce qu'elle n'a pas de coupure brute : un produit acheté il y a 11 commandes ne disparaît pas d'un coup, et elle couvre un peu plus de catalogue (57 % contre 55 %).

## Choix
| Liste | Approche retenue | Raison affichée |
|:--|:--|:--|
| Populaire sur l'île (`popular`) | Villageois différents, sur tout l'historique | « Acheté par 470 villageois de l'île. » ; avec un rayon : « Un des favoris de ce rayon : acheté par 309 villageois. » |
| Vos produits habituels (`usual`) | Fréquence avec demi-vie de 5 commandes | « Dans 8 de vos 10 dernières commandes. », « Dans chacune de vos 10 dernières commandes. » |

Code : `src/trending/scores.py` (approches), `src/recommend.py` (`popular()` et `usual()`, avec score, raison, filtres allergènes, régimes et ruptures).

**Nouvelle baseline pour « Buy it again »** : sur le protocole commun (mode `repeat`), le classifieur de la feature 2 doit battre **NDCG@5 = 0.8040** (demi-vie) et non plus 0.7826 (fréquence seule). Les 0.8284 du rapport `buy_again.md` ont été mesurés avec un autre découpage, et sont à recalculer sur ce protocole pour être comparés.

## Garanties et performance
- Aucun produit contenant un allergène déclaré, aucun produit aux allergènes non renseignés pour un villageois qui a déclaré une allergie, régimes respectés, aucun produit en rupture. Ces règles sont vérifiées par les tests communs de `tests/test_recommend.py`, qui passent aussi pour `popular` et `usual`.
- `popular` fonctionne sans villageois. `usual` répond `no_history` pour un villageois sans commande : le site bascule alors sur `cold_start`.
- Temps de réponse mesurés (WSL, médiane sur 20 appels, après chargement) : `popular` 20 ms, `usual` 44 ms, pour un objectif du contrat inférieur à 300 ms. Le premier appel charge les données en 2.7 s : c'est le `warming_up` du service.

## Limites
- Split provisoire (D-15) : à recalculer si le protocole officiel arrive (`src/evaluation.py` seul à modifier).
- Mode `new` pour « Populaire » : la liste est jugée sur sa capacité à faire découvrir, comme les baselines des features 3 et 4. Elle n'est pas mesurée sur les produits déjà achetés, ce qui est le rôle de « Vos produits habituels ».
- La popularité est calculée une fois au démarrage du service : elle ne suit pas les ventes du site en direct.
