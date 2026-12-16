"""Feature 5 — Cold start : recommander à un villageois qui a peu ou pas de commandes.

Trois signaux, tous déclarés ou observés, jamais déduits :
  - la popularité sur l'île (villageois différents, comme « Populaire sur l'île ») ;
  - les rayons préférés déclarés à l'inscription (`favorite_categories`) ;
  - ses premières commandes, dès qu'il en a (même décroissance que « Vos produits habituels »).

Le poids de chaque signal est choisi par la mesure (reports/cold_start.md).
Toutes les fonctions renvoient un vecteur aligné sur `product_ids` (catalogue trié par id).
"""
from __future__ import annotations

import numpy as np
import pandas as pd


def popularity_vector(orders: pd.DataFrame, product_ids: np.ndarray) -> np.ndarray:
    """Villageois différents qui ont acheté chaque produit, divisé par le maximum (entre 0 et 1)."""
    buyers = orders.groupby("product_id")["user_id"].nunique()
    pop = pd.Series(product_ids).map(buyers).fillna(0).to_numpy(float)
    return pop / pop.max() if pop.max() else pop


def favorite_mask(catalog: pd.DataFrame, favorites) -> np.ndarray:
    """Vrai pour les produits d'un rayon (catégorie ou sous-catégorie) déclaré préféré."""
    favorites = list(favorites)
    return (catalog["subcategory"].isin(favorites) | catalog["category"].isin(favorites)).to_numpy()


def history_weights(history: pd.DataFrame, product_ids: np.ndarray, half_life: float = 5.0) -> np.ndarray:
    """Poids de chaque produit dans les commandes du villageois, la plus récente comptant le plus.

    Une commande vieille de `half_life` commandes compte moitié moins que la dernière.
    Divisé par le maximum (entre 0 et 1) ; zéro partout sans historique.
    """
    if history.empty:
        return np.zeros(len(product_ids))
    lines = history.drop_duplicates(["order_number", "product_id"])
    age = lines["order_number"].max() - lines["order_number"]
    weight = (0.5 ** (age / half_life)).groupby(lines["product_id"]).sum()
    h = pd.Series(product_ids).map(weight).fillna(0).to_numpy(float)
    return h / h.max() if h.max() else h


def similarity_to_history(sim: np.ndarray, hist: np.ndarray) -> np.ndarray:
    """Ressemblance (contenu) de chaque produit avec ceux déjà achetés, pondérée par `hist`."""
    if not hist.any():
        return np.zeros(len(hist))
    s = sim[:, hist > 0] @ hist[hist > 0] / hist.sum()
    return s / s.max() if s.max() else s


def cold_start_scores(pop: np.ndarray, fav: np.ndarray, hist: np.ndarray | None = None,
                      fav_weight: float = 1.0, hist_weight: float = 10.0,
                      sim_to_hist: np.ndarray | None = None, sim_weight: float = 0.0) -> np.ndarray:
    """Score = popularité + fav_weight si rayon préféré + hist_weight × historique
    (+ sim_weight × ressemblance avec l'historique, variante évaluée mais non retenue).

    La popularité est entre 0 et 1 : avec fav_weight ≥ 1, tout produit d'un rayon préféré passe
    devant les autres ; avec hist_weight > fav_weight, ce qui a été acheté passe devant tout.
    """
    score = pop + fav_weight * fav
    if hist is not None:
        score = score + hist_weight * hist
    if sim_to_hist is not None and sim_weight:
        score = score + sim_weight * sim_to_hist
    return score
