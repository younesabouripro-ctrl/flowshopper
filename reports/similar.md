# Feature 3 — Produits similaires

## Protocole
Protocole commun (`src/evaluation.py`, split provisoire D-15) : dernière commande de chaque villageois en test. Candidats et pertinents : produits jamais achetés par le villageois. K = 5. 787 villageois évalués.

La similarité (qui ne regarde que le catalogue) sert ici à recommander : le score d'un produit pour un villageois est la somme de ses ressemblances avec ce qu'il a déjà acheté. C'est une mesure indirecte : « similaire » n'a pas de bonne réponse unique, c'est pourquoi elle est complétée par les contrôles ci-dessous.

## Résultats
| | P@5 | R@5 | NDCG@5 | ± NDCG@5 | Couverture |
|:--|--:|--:|--:|--:|--:|
| Baseline : produits les plus achetés | 0.0213 | 0.0415 | 0.0354 | 0.0045 | 0.0257 |
| Texte seul (TF-IDF) | 0.0175 | 0.0378 | 0.0315 | 0.0043 | 0.4598 |
| Numérique seul (nutrition, Nutri-Score, prix par unité) | 0.0056 | 0.0118 | 0.0099 | 0.0025 | 0.2344 |
| Combinaison équilibrée (texte 40 %, prix/nutrition 40 %) | 0.0104 | 0.0223 | 0.0173 | 0.0031 | 0.2757 |
| Combinaison texte 55 % | 0.0137 | 0.0288 | 0.0211 | 0.0033 | 0.3181 |
| Combinaison texte 80 % | 0.0163 | 0.0330 | 0.0271 | 0.0038 | 0.4107 |
| Combinaison texte 90 % | 0.0178 | 0.0395 | 0.0296 | 0.0040 | 0.4665 |

## Analyse
- Approche choisie : **Combinaison texte 90 %** (NDCG@5 = 0.0296 ± 0.0040). Baseline : 0.0354 ± 0.0045. Texte seul : 0.0315 ± 0.0043.
- Sur la mesure d'achat, elle n'est **pas distinguable de la baseline** (écart inférieur à deux erreurs standard) : un contenu seul prédit mal les achats de découverte, c'est le rôle de la feature 4 (collaborative). La feature 3 est jugée sur la qualité des alternatives (contrôles ci-dessous), pas sur la prédiction d'achat.
- Ajouter du prix et de la nutrition au texte dégrade la mesure : le poids du texte passe de 90 % à 40 % et le NDCG@5 de 0.0296 à 0.0173. Les villageois achètent par type de produit, pas par proximité de prix. Les 5 % de prix/nutrition servent à départager des produits de même texte, et alimentent les raisons.
- Couverture du catalogue : 46.7% contre 2.6% pour la baseline : les suggestions ne sont pas les mêmes pour tout le monde.

## Contrôles sur le catalogue entier (896 produits × 2 modes, k = 5)
- Même produit suggéré (autre taille, ou autre marque en mode similar) : **0** sur 6722 suggestions.
- Suggestions dans le même rayon : 99.9% (100 % imposé en mode `replace`).
- Produits sans aucune suggestion (on préfère se taire) : 94 sur 1792.
- Allergènes : 5734 suggestions vérifiées pour les villageois qui ont déclaré une allergie, **0 contenant un allergène déclaré**, 0 aux allergènes non renseignés (doit rester 0, règle D-07).
- Conséquence de D-07 pour un villageois allergique (V-0015) : produits SANS aucune suggestion, par catégorie : Food 242/571, Household 105/105, Personal Care 95/95, Beverages 25/65, Baby 29/30, Pet 30/30. Le champ allergènes est vide pour 100 % des rayons ménage, soins et animaux, donc tout le non-alimentaire est écarté. À discuter en équipe (décision à consigner dans DECISIONS.md).

## Vérification à la main sur des produits de référence

**Baguette** : Coral Bay Gourmet Baguette 1 piece (FS-0001)

- mode `similar` :
  - Coral Bay Gourmet Brioche loaf 400 g — Même rayon (Boulangerie), même Nutri-Score C.
  - Driftwood Farms White sliced bread 500 g — Même rayon (Boulangerie), même Nutri-Score C, tous deux vegan.
- mode `replace` :
  - Flowshopper Basics Baguette 1 piece — Pour le remplacer : même rayon (Boulangerie), 52 % moins cher à la pièce, même Nutri-Score C, tous deux vegan.
  - Coral Bay Gourmet Brioche loaf 400 g — Pour le remplacer : même rayon (Boulangerie), même Nutri-Score C.
  - Driftwood Farms White sliced bread 500 g — Pour le remplacer : même rayon (Boulangerie), même Nutri-Score C, tous deux vegan.

**Riz arborio** : Coral Bay Gourmet Arborio rice 1 kg (FS-0295)

- mode `similar` :
  - (aucune suggestion)
- mode `replace` :
  - Driftwood Farms Arborio rice 1 kg — Pour le remplacer : même rayon (Épicerie), 14 % moins cher au kilo, même Nutri-Score B, tous deux vegan, sans gluten.

**Mozzarella** : Driftwood Farms Mozzarella cheese 200 g (FS-0059)

- mode `similar` :
  - Driftwood Farms Cottage cheese 250 g — Même rayon (Crèmerie et œufs), 37 % moins cher au kilo, Nutri-Score B (contre C), tous deux bio, végétariens.
  - Driftwood Farms Goat cheese 200 g — Même rayon (Crèmerie et œufs), prix proche au kilo, Nutri-Score D (contre C), tous deux bio, végétariens.
  - Driftwood Farms Grated Emmental cheese 200 g — Même rayon (Crèmerie et œufs), prix proche au kilo, même Nutri-Score C, tous deux bio, végétariens.
- mode `replace` :
  - Flowshopper Basics Mozzarella cheese 200 g — Pour le remplacer : même rayon (Crèmerie et œufs), 34 % moins cher au kilo, même Nutri-Score C.
  - Driftwood Farms Cottage cheese 250 g — Pour le remplacer : même rayon (Crèmerie et œufs), 37 % moins cher au kilo, Nutri-Score B (contre C).
  - Driftwood Farms Goat cheese 200 g — Pour le remplacer : même rayon (Crèmerie et œufs), prix proche au kilo, Nutri-Score D (contre C).

**Shampooing** : Moonlit Spa Shampoo for normal hair 250 ml (FS-0774)

- mode `similar` :
  - Moonlit Spa Shampoo for dry hair 500 ml — Même rayon (Cheveux et corps), prix proche au litre.
  - Moonlit Spa Shampoo for curly hair 250 ml — Même rayon (Cheveux et corps), prix proche au litre.
  - Moonlit Spa Conditioner 250 ml — Même rayon (Cheveux et corps), 18 % plus cher au litre.
- mode `replace` :
  - Soft Breeze Shampoo for normal hair 250 ml — Pour le remplacer : même rayon (Cheveux et corps), 31 % moins cher au litre.
  - Moonlit Spa Shampoo for dry hair 500 ml — Pour le remplacer : même rayon (Cheveux et corps), prix proche au litre.
  - Moonlit Spa Shampoo for curly hair 250 ml — Pour le remplacer : même rayon (Cheveux et corps), prix proche au litre.

**Eau plate** : Fizzwick Still water 1.5 L (FS-0615)

- mode `similar` :
  - Flowshopper Basics Lemonade 1.5 L — Même rayon (Eaux et boissons), 222 % plus cher au litre, Nutri-Score D (contre A), tous deux vegan, sans gluten.
  - Island Harvest Sparkling water 6 L — Même rayon (Eaux et boissons), 40 % plus cher au litre, même Nutri-Score A, tous deux vegan, sans gluten.
  - Fizzwick Coconut water 1 L — Même rayon (Eaux et boissons), 1191 % plus cher au litre, Nutri-Score B (contre A), tous deux vegan, sans gluten.
- mode `replace` :
  - Flowshopper Basics Still water 1.5 L — Pour le remplacer : même rayon (Eaux et boissons), 27 % moins cher au litre, même Nutri-Score A.
  - Island Harvest Still water 1.5 L — Pour le remplacer : même rayon (Eaux et boissons), prix proche au litre, même Nutri-Score A.
  - Flowshopper Basics Lemonade 1.5 L — Pour le remplacer : même rayon (Eaux et boissons), 222 % plus cher au litre, Nutri-Score D (contre A).
