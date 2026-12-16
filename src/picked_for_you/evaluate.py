"""Feature 4 — Picked for you : comparaison des approches sur le protocole commun.

Mode « new » de src/evaluation.py : seuls les produits jamais achetés comptent.
Les poids de l'hybride sont choisis sur une validation (avant-dernière commande,
avec uniquement les commandes d'avant), jamais sur le test.

Lancement : python -m src.picked_for_you.evaluate
"""
import itertools

import numpy as np
import pandas as pd

from src.content_similarity import product_similarity
from src.data_loader import load_catalog, load_orders
from src.evaluation import evaluate, markdown_table, temporal_split
from src.picked_for_you.hybrid import normalize, score_content
from src.picked_for_you.model import build_matrix, score_item_knn, score_popularity, score_svd

WEIGHT_GRID = [w for w in itertools.product((0, 0.1, 0.2, 0.3, 0.45, 0.5, 0.6, 0.8, 1), repeat=3)
               if abs(sum(w) - 1) < 1e-9]


def components(train: pd.DataFrame, users: list, items: list, sim: np.ndarray):
    R = build_matrix(train, users, items)
    return R, {
        "svd": normalize(score_svd(R)),
        "knn": normalize(score_item_knn(R)),
        "content": normalize(score_content(R, sim)),
    }


def rank_fn(scores: np.ndarray, users: list, items: list):
    u_idx = {u: i for i, u in enumerate(users)}
    order = np.argsort(-scores, axis=1)[:, :200]  # assez large une fois les achats retirés
    return lambda user_id, exclude: [items[j] for j in order[u_idx[user_id]]]


def hybrid(parts: dict, w: tuple) -> np.ndarray:
    return w[0] * parts["svd"] + w[1] * parts["knn"] + w[2] * parts["content"]


def main() -> None:
    orders, catalog = load_orders(), load_catalog()
    users = sorted(orders["user_id"].unique())
    items = sorted(catalog["id"])
    sim = product_similarity(catalog)
    n = len(items)

    # Validation : avant-dernière commande
    train, test = temporal_split(orders)
    val_train, val_test = temporal_split(train)
    _, val_parts = components(val_train, users, items, sim)
    val_scores = {w: evaluate(rank_fn(hybrid(val_parts, w), users, items), val_train, val_test, n)["NDCG@5"]
                  for w in WEIGHT_GRID}
    best = max(val_scores, key=val_scores.get)
    print("Poids (SVD, kNN, contenu) choisis sur la validation :", best,
          f"— NDCG@5 validation {val_scores[best]:.4f}")
    print("Top 5 validation :", sorted(val_scores.items(), key=lambda x: -x[1])[:5])

    # Test
    R, parts = components(train, users, items, sim)
    approaches = {
        "Baseline (popularité)": score_popularity(R),
        "Content-based seul": parts["content"],
        "Item-kNN": parts["knn"],
        "SVD (50 facteurs)": parts["svd"],
        "Hybride (0.45 / 0.45 / 0.10)": hybrid(parts, (0.45, 0.45, 0.10)),
        f"Hybride (poids validation {best})": hybrid(parts, best),
    }
    results = {name: evaluate(rank_fn(s, users, items), train, test, n) for name, s in approaches.items()}
    print(f"\n## Mode new, K = 5 — {next(iter(results.values()))['villageois évalués']} villageois évalués")
    print(markdown_table(results))


if __name__ == "__main__":
    main()
