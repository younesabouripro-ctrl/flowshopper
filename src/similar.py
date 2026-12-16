"""Feature 3 : produits similaires (« Vous aimerez aussi… ») et « Remplacer par… ».

Approche content-based : seul le catalogue est utilisé, jamais l'historique d'achat, donc
cela marche aussi pour un produit que personne n'a encore acheté.

La similarité entre deux produits combine quatre ressemblances (poids dans WEIGHTS) :
  - texte      : TF-IDF sur le nom (sans la marque ni la taille), la description et le rayon ;
  - numérique  : nutrition, Nutri-Score et prix PAR UNITÉ (jamais un prix au kilo comparé à
                 un prix à la pièce) ;
  - étiquettes : bio, vegan, sans gluten... (Jaccard) ;
  - rayon      : petit bonus quand les deux produits sont dans le même rayon.

Règles qui s'appliquent à toutes les réponses :
  - jamais le produit lui-même, ni le même produit dans une autre taille ;
  - jamais un produit en rupture, ni contenant un allergène déclaré, ni aux allergènes
    inconnus pour un villageois allergique, ni contraire à un régime déclaré (is_allowed) ;
  - mieux vaut une liste vide qu'un produit sans rapport (seuil MIN_SCORE).
"""
from __future__ import annotations

import re
from dataclasses import asdict
from functools import lru_cache

import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from src.recommend import Recommendation, RecommendationError, _data, _profile, is_allowed

MODES = ("similar", "replace")
# Choisis avec reports/similar.md : au-delà de 10 % de prix/nutrition, la mesure se dégrade.
WEIGHTS = {"text": 0.90, "numeric": 0.05, "labels": 0.00, "subcategory": 0.05}
MIN_SCORE = 0.25  # en dessous, le produit n'a pas assez de points communs : on se tait
MAX_REASON = 120  # contrat §5 : la raison tient en 120 caractères

NUTRITION = ["energy_kcal", "fat_g", "saturated_fat_g", "sugars_g", "salt_g", "protein_g", "fiber_g"]
NUTRISCORE_RANK = {"A": 0.0, "B": 0.25, "C": 0.5, "D": 0.75, "E": 1.0}

SUBCATEGORY_FR = {
    "Baby": "Bébé", "Juices & Smoothies": "Jus et smoothies", "Water & Soft Drinks": "Eaux et boissons",
    "Bakery": "Boulangerie", "Dairy & Eggs": "Crèmerie et œufs", "Frozen": "Surgelés",
    "Fruits & Vegetables": "Fruits et légumes", "Meat & Fish": "Viandes et poissons", "Pantry": "Épicerie",
    "Snacks & Sweets": "Snacks et sucreries", "Cleaning": "Entretien", "Paper & Kitchen": "Papier et cuisine",
    "Hair & Body": "Cheveux et corps", "Hygiene": "Hygiène", "Oral Care": "Soins bucco-dentaires", "Pet": "Animaux",
}
UNIT_FR = {"per kg": "au kilo", "per L": "au litre", "per piece": "à la pièce"}
LABEL_FR = {"organic": "bio", "vegan": "vegan", "vegetarian": "végétariens", "gluten_free": "sans gluten",
            "lactose_free": "sans lactose", "sugar_free": "sans sucre", "ecolabel": "écolabel",
            "fragrance_free": "sans parfum"}


def _split(value) -> set:
    return set(value.split("|")) if isinstance(value, str) and value else set()


def _base_name(row: pd.Series) -> str:
    """Nom sans la marque ni la taille : « Basmati rice »."""
    name = row["name"]
    if isinstance(row["brand"], str) and name.startswith(row["brand"]):
        name = name[len(row["brand"]):]
    name = re.sub(r"\b(pack of|size|\d+([.,]\d+)?|kg|g|ml|cl|l|pieces?|x)\b", " ", name, flags=re.I)
    return re.sub(r"\s+", " ", name).strip(" -").lower()


def family_key(catalog: pd.DataFrame) -> pd.Series:
    """Deux produits de même marque et même nom, seule la taille change = même famille."""
    return catalog["brand"].fillna("") + "|" + catalog.apply(_base_name, axis=1)


def text_similarity(catalog: pd.DataFrame) -> np.ndarray:
    base = catalog.apply(_base_name, axis=1)
    text = (catalog["subcategory"].fillna("") + " ") * 2 + base + " " + catalog["description"].fillna("")
    tfidf = TfidfVectorizer(stop_words="english", sublinear_tf=True, ngram_range=(1, 2), min_df=2)
    return cosine_similarity(tfidf.fit_transform(text))


def _percentile(values: pd.Series, groups: pd.Series | None = None) -> pd.Series:
    """Rang de chaque valeur entre 0 et 1 (NaN conservé), éventuellement groupe par groupe."""
    if groups is None:
        return values.rank(pct=True)
    return values.groupby(groups).rank(pct=True)


def numeric_similarity(catalog: pd.DataFrame) -> np.ndarray:
    """1 − écart moyen sur les caractéristiques que les deux produits possèdent.

    Le prix compare le prix PAR UNITÉ, et seulement entre produits de même base
    (kilo, litre ou pièce) : sinon la caractéristique est ignorée pour cette paire.
    """
    n = len(catalog)
    columns, weights, masks = [], [], []
    for col in NUTRITION:
        columns.append(_percentile(catalog[col]).to_numpy(float))
        weights.append(1.0)
        masks.append(None)
    columns.append(catalog["nutriscore"].map(NUTRISCORE_RANK).to_numpy(float))
    weights.append(2.0)
    masks.append(None)
    basis = catalog["unit_price_basis"]
    columns.append(_percentile(np.log(catalog["unit_price_bells"]), basis).to_numpy(float))
    weights.append(2.0)
    masks.append((basis.to_numpy()[:, None] == basis.to_numpy()[None, :]))

    diff, total = np.zeros((n, n)), np.zeros((n, n))
    for x, w, same in zip(columns, weights, masks):
        ok = ~np.isnan(x)
        both = ok[:, None] & ok[None, :]
        if same is not None:
            both &= same
        d = np.abs(np.nan_to_num(x)[:, None] - np.nan_to_num(x)[None, :])
        diff += np.where(both, w * d, 0.0)
        total += np.where(both, w, 0.0)
    return np.where(total > 0, 1 - diff / np.where(total > 0, total, 1), 0.0)


def label_similarity(catalog: pd.DataFrame) -> np.ndarray:
    tokens = [_split(v) for v in catalog["labels"]]
    vocab = sorted(set().union(*tokens))
    m = np.array([[t in s for t in vocab] for s in tokens], dtype=float)
    inter = m @ m.T
    union = m.sum(1)[:, None] + m.sum(1)[None, :] - inter
    return np.where(union > 0, inter / np.where(union > 0, union, 1), 0.0)


def component_matrices(catalog: pd.DataFrame) -> dict[str, np.ndarray]:
    """Les quatre ressemblances produit × produit (catalogue trié par id), diagonale à 0."""
    sub = catalog["subcategory"].to_numpy()
    parts = {
        "text": text_similarity(catalog),
        "numeric": numeric_similarity(catalog),
        "labels": label_similarity(catalog),
        "subcategory": (sub[:, None] == sub[None, :]).astype(float),
    }
    for m in parts.values():
        np.fill_diagonal(m, 0.0)
    return parts


def combine(parts: dict[str, np.ndarray], weights: dict | None = None) -> np.ndarray:
    """Moyenne pondérée des ressemblances (poids dans WEIGHTS par défaut)."""
    weights = weights or WEIGHTS
    return sum(weights[name] * parts[name] for name in weights) / sum(weights.values())


def similarity_matrices(catalog: pd.DataFrame, weights: dict | None = None) -> dict[str, np.ndarray]:
    parts = component_matrices(catalog)
    parts["combined"] = combine(parts, weights)
    return parts


def _comparable_size(target: pd.Series, cand: pd.Series) -> bool:
    """En mode « replace », le même produit chez une autre marque doit avoir exactement la même taille
    (une autre taille du même produit n'est pas une suggestion utile)."""
    if _base_name(target) != _base_name(cand) or target["unit"] != cand["unit"]:
        return True
    return cand["size"] == target["size"]


@lru_cache(maxsize=1)
def _model() -> dict:
    _, catalog, _ = _data()
    catalog = catalog.sort_values("id").reset_index(drop=True)
    return {
        "catalog": catalog,
        "index": {pid: i for i, pid in enumerate(catalog["id"])},
        "family": family_key(catalog).to_numpy(),
        "base": catalog.apply(_base_name, axis=1).to_numpy(),
        "sim": combine(component_matrices(catalog)),
    }


def _reason(target: pd.Series, cand: pd.Series, mode: str) -> str:
    """Ce que les deux produits ont en commun, et ce qui change (120 caractères au plus)."""
    sub = SUBCATEGORY_FR.get(cand["subcategory"], cand["subcategory"])
    head = f"Pour le remplacer : même rayon ({sub})" if mode == "replace" else f"Même rayon ({sub})"
    if target["subcategory"] != cand["subcategory"]:
        head = f"Pour le remplacer : rayon {sub}" if mode == "replace" else f"Rayon proche : {sub}"
    pieces = []
    if target["unit_price_basis"] == cand["unit_price_basis"] and target["unit_price_bells"] > 0:
        ratio = cand["unit_price_bells"] / target["unit_price_bells"]
        unit = UNIT_FR[cand["unit_price_basis"]]
        if ratio <= 0.9:
            pieces.append(f"{round((1 - ratio) * 100)} % moins cher {unit}")
        elif ratio >= 1.1:
            pieces.append(f"{round((ratio - 1) * 100)} % plus cher {unit}")
        else:
            pieces.append(f"prix proche {unit}")
    t_ns, c_ns = target["nutriscore"], cand["nutriscore"]
    if isinstance(t_ns, str) and isinstance(c_ns, str):
        pieces.append(f"même Nutri-Score {c_ns}" if t_ns == c_ns else f"Nutri-Score {c_ns} (contre {t_ns})")
    shared = [LABEL_FR[x] for x in LABEL_FR if x in _split(target["labels"]) & _split(cand["labels"])]
    if shared:
        pieces.append("tous deux " + ", ".join(shared[:2]))
    reason = head
    for piece in pieces:  # on ajoute tant que cela tient dans la limite
        if len(reason) + len(piece) + 3 <= MAX_REASON:
            reason += ", " + piece
    return reason + "."


def similar(product_id: str, k: int = 5, user_id: str | None = None, mode: str = "similar") -> list[dict]:
    """Produits proches de `product_id`.

    mode="similar" : alternatives à découvrir, dans le même type de produits (catégorie).
    mode="replace" : remplaçants, uniquement dans le même rayon.
    `user_id` (facultatif) applique ses allergènes et régimes déclarés.
    """
    if mode not in MODES:
        raise RecommendationError("invalid_parameter", f"mode doit valoir 'similar' ou 'replace', pas '{mode}'.")
    if not isinstance(k, int) or not 1 <= k <= 20:
        raise RecommendationError("invalid_parameter", "k doit être un entier entre 1 et 20.")
    model = _model()
    if product_id not in model["index"]:
        raise RecommendationError("unknown_product", f"Produit inconnu : {product_id}.")

    catalog, family, base = model["catalog"], model["family"], model["base"]
    i = model["index"][product_id]
    target = catalog.iloc[i]
    allergens, diets = _profile(user_id) if user_id else (set(), set())

    results = []
    seen_bases = set()
    for j in np.argsort(-model["sim"][i]):
        score = float(model["sim"][i, j])
        if score < MIN_SCORE or len(results) == k:
            break
        cand = catalog.iloc[j]
        if j == i or family[j] == family[i]:  # lui-même ou le même produit en une autre taille
            continue
        if mode == "similar" and base[j] == base[i]:  # même produit sous une autre marque ou une autre taille
            continue
        if cand["category"] != target["category"]:
            continue
        if mode == "replace" and (cand["subcategory"] != target["subcategory"] or not _comparable_size(target, cand)):
            continue
        if not is_allowed(cand, allergens, diets):  # rupture, allergène, régime, allergènes inconnus
            continue
        if mode == "similar" and base[j] in seen_bases:  # un seul produit par nom : pas trois fois le même lait
            continue
        seen_bases.add(base[j])
        results.append(asdict(Recommendation(cand["id"], cand["name"], round(score, 3), _reason(target, cand, mode))))
    return results


if __name__ == "__main__":
    import json
    print(json.dumps(similar("FS-0001"), ensure_ascii=False, indent=2))
