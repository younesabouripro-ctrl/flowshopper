"""Feature 4 — Picked for you : approche hybride collaboratif + content-based.

Combinaison par scores pondérés, après normalisation min-max par villageois pour
rendre les trois sources comparables. Le content-based seul est faible sur ces
données, il reçoit donc un poids réduit : il sert surtout à élargir la couverture
et à produire des explications ("proche de ton produit habituel").
"""
import numpy as np
import pandas as pd

from src.content_similarity import product_similarity
from src.data_loader import load_catalog, load_orders, split_last_order
from src.picked_for_you.model import build_matrix, evaluate, score_item_knn, score_popularity, score_svd

WEIGHTS = {"svd": 0.6, "knn": 0.3, "content": 0.1}  # choisis sur la validation (src/picked_for_you/evaluate.py)


def normalize(scores: np.ndarray) -> np.ndarray:
    low = scores.min(axis=1, keepdims=True)
    high = scores.max(axis=1, keepdims=True)
    return (scores - low) / (high - low + 1e-9)


def score_content(R, sim: np.ndarray) -> np.ndarray:
    return np.asarray(R.astype(float).log1p() @ sim)


def score_hybrid(R, sim: np.ndarray, weights: dict = WEIGHTS) -> np.ndarray:
    return (weights["svd"] * normalize(score_svd(R))
            + weights["knn"] * normalize(score_item_knn(R))
            + weights["content"] * normalize(score_content(R, sim)))


def main() -> None:
    orders = load_orders()
    catalog = load_catalog()
    train, test = split_last_order(orders)
    users = sorted(orders["user_id"].unique())
    items = sorted(catalog["id"])
    R = build_matrix(train, users, items)
    sim = product_similarity(catalog)

    u_idx = {u: i for i, u in enumerate(users)}
    i_idx = {p: j for j, p in enumerate(items)}
    bought = set(zip(train["user_id"], train["product_id"]))
    relevant = {}
    for user, product in zip(test["user_id"], test["product_id"]):
        if (user, product) not in bought:
            relevant.setdefault(u_idx[user], set()).add(i_idx[product])

    n = len(items)
    results = {
        "Baseline (popularité)": evaluate(score_popularity(R), R, relevant, n),
        "Content-based seul": evaluate(score_content(R, sim), R, relevant, n),
        "Item-kNN": evaluate(score_item_knn(R), R, relevant, n),
        "SVD (50 facteurs)": evaluate(score_svd(R), R, relevant, n),
        "Hybride (kNN + SVD + content)": evaluate(score_hybrid(R, sim), R, relevant, n),
    }
    print(pd.DataFrame(results).T.round(4).to_markdown())


if __name__ == "__main__":
    main()
