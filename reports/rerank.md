# Recherche réordonnée (`POST /search/rerank`)

## Question
Quand un villageois connecté cherche « Bakery » ou « milk », le site trouve jusqu'à 500 produits, triés par rayon puis par nom (D-24). Dans quel ordre les lui montrer pour qu'il trouve vite ce qu'il vient acheter ? Le service renvoie **les mêmes identifiants**, seulement réordonnés.

## Protocole
Même split que le protocole commun (`src/evaluation.py`) : la dernière commande de chaque villageois est le test, les précédentes son historique.
- On simule des recherches qui mènent à un produit de sa commande test, exactement comme le site les fait (`LIKE %q%` sur le nom, la marque et le sous-rayon, 500 résultats au plus, triés par rayon puis par nom). Trois types de recherche :
  - **rayon** : le sous-rayon du produit (« Bakery »), 93 résultats en moyenne ;
  - **mot** : le type de produit, c'est-à-dire le dernier mot du nom sans marque ni taille (« Baguette »), 36 résultats ;
  - **marque** : la marque du produit, 171 résultats.
- Pertinents : les produits de sa commande test présents dans les résultats.
- Deux scénarios :
  - **commande suivante** : les recherches partent de toute sa commande test, comme dans la vraie vie ;
  - **produit jamais acheté** : elles ne partent que des produits qu'il n'avait jamais pris. C'est le cas le plus difficile pour un tri personnalisé.
- 3 recherches par villageois et par type. Métriques :
  - NDCG@10 ;
  - MRR (rang réciproque du premier produit pertinent) ;
  - part des produits pertinents trouvés en première page du site (24 produits).
- Allergènes, régimes déclarés et ruptures passent à la fin, comme en production.
- Le poids de l'historique est choisi sur une moitié des villageois et appliqué à l'autre. Chaque choix est vérifié par une comparaison appariée (chaque villageois comparé à lui-même) : un gain n'est retenu comme réel que s'il dépasse deux erreurs standard.

Recalcul : `python -m src.rerank.evaluate` (environ 20 s).

## Résultats

### Scénario « commande suivante » (989 villageois)
| Approche | NDCG@10 | MRR | Trouvés en page 1 |
|:--|--:|--:|--:|
| Baseline : ordre du site (rayon, nom) | 0.2098 | 0.2179 | 47.2 % |
| Populaire | 0.3408 | 0.3931 | 65.1 % |
| Sans historique : rayons préférés d'abord | 0.3395 | 0.3938 | 64.4 % |
| **Historique, puis populaire** | **0.8028** | **0.8523** | **91.2 %** |
| Historique + rayons préférés | 0.8027 | 0.8526 | 91.2 % |
| Historique + affinité de rayon | 0.8026 | 0.8518 | 91.2 % |

| NDCG@10 par type de recherche | Rayon | Mot | Marque |
|:--|--:|--:|--:|
| Baseline : ordre du site | 0.1128 | 0.4622 | 0.0543 |
| Populaire | 0.2363 | 0.5859 | 0.2002 |
| **Historique, puis populaire** | **0.7837** | **0.8743** | **0.7505** |

### Scénario « produit jamais acheté » (787 villageois)
| Approche | NDCG@10 | MRR | Trouvés en page 1 |
|:--|--:|--:|--:|
| Baseline : ordre du site (rayon, nom) | 0.1846 | 0.1586 | 46.8 % |
| Populaire | 0.2595 | 0.2262 | 61.9 % |
| **Historique, puis populaire** | 0.1916 | 0.1586 | 56.1 % |
| Historique + affinité de rayon | 0.1917 | 0.1583 | 56.4 % |

### Comparaisons appariées (NDCG@10)
| Comparaison | Scénario | Villageois | Écart | Erreur standard | Gain réel | Mieux servis | Moins bien |
|:--|:--|--:|--:|--:|:-:|--:|--:|
| Populaire vs ordre du site | commande suivante | 989 | +0.1311 | 0.0037 | oui | 87.1 % | 12.8 % |
| Rayons préférés d'abord vs populaire (sans historique) | commande suivante | 989 | -0.0013 | 0.0013 | non | 27.5 % | 27.3 % |
| Historique vs populaire | commande suivante | 989 | +0.4620 | 0.0051 | oui | 99.4 % | 0.2 % |
| Historique vs populaire | produit jamais acheté | 787 | -0.0679 | 0.0036 | oui (perte) | 0.0 % | 66.8 % |
| Historique vs ordre du site | produit jamais acheté | 787 | +0.0069 | 0.0047 | non | 47.8 % | 44.9 % |
| Rayons préférés en plus de l'historique | commande suivante | 989 | -0.0001 | 0.0003 | non | 11.4 % | 15.7 % |
| Affinité de rayon en plus de l'historique | commande suivante | 989 | -0.0002 | 0.0002 | non | 13.4 % | 16.5 % |
| Affinité de rayon en plus de l'historique | produit jamais acheté | 787 | +0.0001 | 0.0008 | non | 12.7 % | 10.4 % |

Poids de l'historique choisi sur la validation : ×10 sur les deux moitiés (grille 1, 2, 5, 10).

## Analyse
- **L'ordre du site cache ce qu'on cherche.** Trié par rayon puis par nom, un produit acheté n'est en première page qu'une fois sur deux (47 %). Une recherche par marque est la pire : 0.05 de NDCG@10, car les 171 résultats sont rangés par ordre alphabétique.
- **La popularité seule fait déjà mieux** (+0.13, réel, 87 % des villageois mieux servis). C'est l'ordre retenu pour un villageois sans commande. Les rayons préférés déclarés, qui aident « Pour bien commencer », n'apportent rien ici (-0.001, non significatif) : dans une recherche, le rayon est déjà choisi par la requête.
- **L'historique change tout** : 0.80 de NDCG@10, et 91 % des produits achetés trouvés en première page. Le produit cherché est le premier de la liste plus de 3 fois sur 4 (MRR 0.85). 99 % des villageois sont mieux servis. Un villageois revient surtout pour ses produits habituels : c'est ce qu'il tape dans la recherche.
- **Le prix à payer** : quand il cherche un produit qu'il n'a jamais pris, ses habitudes passent devant. La popularité ferait alors mieux (-0.068, réel), mais la liste n'est **jamais pire que l'ordre du site** (+0.007, non significatif). Comme on ne sait pas d'avance ce qu'il cherche, l'historique est retenu : il gagne +0.46 sur l'ensemble de ses recherches.
- L'affinité de rayon (pousser les rayons où il achète souvent) et les rayons déclarés en plus de l'historique ne changent rien : non retenus.

## Choix
| Situation | Ordre renvoyé |
|:--|:--|
| Villageois avec des commandes (fournies ou reçues du site) | Ce qu'il a acheté, la commande la plus récente comptant le plus, puis le populaire |
| Sans commande : nouveau, inconnu ou effacé (RGPD) | Le populaire (villageois différents) |
| Produit contraire à ses allergènes ou régimes déclarés, ou en rupture | À la fin, sans être retiré : le site doit recevoir les mêmes identifiants |
| Identifiant inconnu du catalogue | Tout à la fin, dans l'ordre reçu |
| Égalité | L'ordre reçu du site |

Le score est celui de « Pour bien commencer » (`src/cold_start/scores.py`) sans les rayons préférés : `10 × historique + popularité`. Code : `rerank()` dans `src/recommend.py` ; évaluation : `src/rerank/evaluate.py` ; tests : `tests/test_rerank.py` et `tests/test_api.py`.

## Garanties et performance
- Toujours **les mêmes identifiants**, doublons compris : vérifié par les tests. L'API garde aussi son filet : une liste modifiée ne serait jamais renvoyée (D-40).
- Une commande reçue du site (`order_placed`, sauf celles du simulateur) compte tout de suite. Après un effacement, l'historique fourni n'est plus utilisé.
- Temps de réponse (WSL, après chargement) : 38 ms pour 500 résultats. Le site attend 800 ms au plus.

## Limites
- Recherches **simulées** à partir des produits achetés : un vrai villageois tape aussi des fautes, des mots partiels ou des produits qu'il n'achète finalement pas.
- Le scénario « commande suivante » favorise l'historique, car beaucoup de produits d'une commande sont des rachats. Si les villageois utilisaient surtout la recherche pour découvrir, la popularité ferait mieux. Les clics sur les résultats (`search_performed`, `product_viewed`) permettraient de le vérifier sur le vrai site.
- La popularité est calculée au démarrage du service et ne suit pas les ventes en direct.
