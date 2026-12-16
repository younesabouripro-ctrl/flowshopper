"""Feature 4 — Picked for you : popularité / item-kNN / factorisation matricielle.

Seuls les produits jamais achetés par le villageois sont candidats et pertinents :
la feature évalue la découverte, pas le réachat.
"""
import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix
from sklearn.decomposition import TruncatedSVD
from sklearn.metrics.pairwise import cosine_similarity

from src.data_loader import load_catalog, load_orders, split_last_order

K = 5


def build_matrix(train: pd.DataFrame, users: list, items: list) -> csr_matrix:
    """Matrice villageois × produit : nombre de commandes contenant le produit."""
    u_idx = {u: i for i, u in enumerate(users)}
    i_idx = {p: j for j, p in enumerate(items)}
    counts = train.groupby(["user_id", "product_id"])["order_id"].nunique().reset_index()
    return csr_matrix(
        (counts["order_id"], (counts["user_id"].map(u_idx), counts["product_id"].map(i_idx))),
        shape=(len(users), len(items)),
    )


def score_popularity(R: csr_matrix) -> np.ndarray:
    # Nombre de villageois distincts, pour ne pas favoriser les gros acheteurs
    pop = np.asarray((R > 0).sum(axis=0)).ravel()
    return np.tile(pop, (R.shape[0], 1)).astype(float)


def score_item_knn(R: csr_matrix) -> np.ndarray:
    # log1p atténue le poids des produits de base achetés à chaque commande
    X = R.astype(float).log1p()
    sim = cosine_similarity(X.T)
    np.fill_diagonal(sim, 0)
    return np.asarray(X @ sim)


def score_svd(R: csr_matrix, n_components: int = 50) -> np.ndarray:
    X = R.astype(float).log1p()
    svd = TruncatedSVD(n_components=n_components, random_state=42)
    U = svd.fit_transform(X)
    return U @ svd.components_


def evaluate(scores: np.ndarray, R: csr_matrix, relevant: dict, n_items: int, k: int = K) -> dict:
    scores = scores.copy()
    scores[R.nonzero()] = -np.inf  # jamais recommander un produit déjà acheté
    top_k = np.argsort(-scores, axis=1)[:, :k]
    discounts = 1 / np.log2(np.arange(2, k + 2))

    precisions, recalls, ndcgs = [], [], []
    for u, rel in relevant.items():
        hits = np.isin(top_k[u], list(rel)).astype(float)
        precisions.append(hits.sum() / k)
        recalls.append(hits.sum() / len(rel))
        ndcgs.append((hits * discounts).sum() / discounts[:min(len(rel), k)].sum())

    return {
        f"P@{k}": np.mean(precisions),
        f"R@{k}": np.mean(recalls),
        f"NDCG@{k}": np.mean(ndcgs),
        "Couverture": len(np.unique(top_k)) / n_items,
    }


def main() -> None:
    orders = load_orders()
    train, test = split_last_order(orders)
    users = sorted(orders["user_id"].unique())
    items = sorted(load_catalog()["id"])
    R = build_matrix(train, users, items)

    u_idx = {u: i for i, u in enumerate(users)}
    i_idx = {p: j for j, p in enumerate(items)}
    bought = set(zip(train["user_id"], train["product_id"]))
    relevant = {}
    for user, product in zip(test["user_id"], test["product_id"]):
        if (user, product) not in bought:
            relevant.setdefault(u_idx[user], set()).add(i_idx[product])

    results = {
        "Baseline (popularité)": evaluate(score_popularity(R), R, relevant, len(items)),
        "Item-kNN": evaluate(score_item_knn(R), R, relevant, len(items)),
        "SVD (50 facteurs)": evaluate(score_svd(R), R, relevant, len(items)),
    }
    print(f"{len(relevant)} villageois avec au moins un nouveau produit en test")
    print(pd.DataFrame(results).T.round(4).to_markdown())


if __name__ == "__main__":
    main()
