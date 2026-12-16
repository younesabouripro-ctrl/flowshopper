"""Protocole d'évaluation commun à toutes les features (décision D-15, provisoire).

Règles, identiques pour tout le monde :
  - Split temporel : la DERNIÈRE commande de chaque villageois est le test, toutes les
    commandes d'avant forment l'entraînement. Aucune information du test n'est visible
    pendant l'entraînement (pas de fuite).
  - Mode « new » (découverte : features 3, 4, cold start) : les produits pertinents sont
    ceux de la commande test que le villageois n'avait JAMAIS achetés avant.
  - Mode « repeat » (réachat : features 1 et 2) : les produits pertinents sont ceux de la
    commande test que le villageois avait déjà achetés.
  - Courtes listes : K = 5 par défaut.
  - Métriques : Precision@K, Recall@K, NDCG@K, et couverture du catalogue.

Pour changer de protocole officiel, il suffit de modifier ce fichier : les rapports se
recalculent avec `python -m src.similar_eval`.
"""
from __future__ import annotations

import math
from typing import Callable, Iterable

import pandas as pd

K = 5


def temporal_split(orders: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Dernière commande de chaque villageois = test, le reste = entraînement."""
    last = orders.groupby("user_id")["order_number"].transform("max")
    is_test = orders["order_number"] == last
    return orders[~is_test].copy(), orders[is_test].copy()


def relevant_items(train: pd.DataFrame, test: pd.DataFrame, mode: str = "new",
                   require_history: bool = True) -> dict[str, set]:
    """Produits pertinents par villageois, selon le mode (« new » ou « repeat »).

    Un villageois sans aucune commande d'entraînement (une seule commande au total) relève du
    cold start : il est écarté ici (require_history=True) et évalué à part.
    """
    if mode not in ("new", "repeat"):
        raise ValueError("mode doit valoir 'new' ou 'repeat'")
    bought = train.groupby("user_id")["product_id"].agg(set).to_dict()
    relevant = {}
    for user_id, rows in test.groupby("user_id"):
        if require_history and user_id not in bought:
            continue
        in_test = set(rows["product_id"])
        before = bought.get(user_id, set())
        items = in_test - before if mode == "new" else in_test & before
        if items:  # un villageois sans produit pertinent n'est pas évalué
            relevant[user_id] = items
    return relevant


def precision_at_k(recs: list, relevant: set, k: int = K) -> float:
    return sum(1 for r in recs[:k] if r in relevant) / k


def recall_at_k(recs: list, relevant: set, k: int = K) -> float:
    return sum(1 for r in recs[:k] if r in relevant) / len(relevant) if relevant else 0.0


def ndcg_at_k(recs: list, relevant: set, k: int = K) -> float:
    dcg = sum(1 / math.log2(i + 2) for i, r in enumerate(recs[:k]) if r in relevant)
    ideal = sum(1 / math.log2(i + 2) for i in range(min(k, len(relevant))))
    return dcg / ideal if ideal else 0.0


RankFn = Callable[[str, set], Iterable[str]]


def evaluate(rank_fn: RankFn, train: pd.DataFrame, test: pd.DataFrame, catalog_size: int,
             mode: str = "new", k: int = K, require_history: bool = True) -> dict:
    """Évalue une approche.

    rank_fn(user_id, exclude) renvoie les identifiants de produits classés du meilleur au
    moins bon. Le protocole retire lui-même les produits à exclure (déjà achetés en mode
    « new »), pour qu'aucune approche ne puisse tricher en les laissant dans sa liste.
    """
    relevant = relevant_items(train, test, mode, require_history)
    bought = train.groupby("user_id")["product_id"].agg(set).to_dict()
    p, r, n, shown = [], [], [], set()
    for user_id, rel in relevant.items():
        exclude = bought.get(user_id, set()) if mode == "new" else set()
        # sans doublon ni produit exclu : une approche ne peut pas gonfler son score en répétant un produit
        ranked = list(dict.fromkeys(x for x in rank_fn(user_id, exclude) if x not in exclude))[:k]
        p.append(precision_at_k(ranked, rel, k))
        r.append(recall_at_k(ranked, rel, k))
        n.append(ndcg_at_k(ranked, rel, k))
        shown.update(ranked)
    count = len(relevant)
    spread = (sum((x - sum(n) / count) ** 2 for x in n) / count) ** 0.5
    return {
        "villageois évalués": count,
        f"P@{k}": sum(p) / count,
        f"R@{k}": sum(r) / count,
        f"NDCG@{k}": sum(n) / count,
        f"± NDCG@{k}": spread / count ** 0.5,  # erreur standard : en dessous, deux approches ne se distinguent pas
        "Couverture": len(shown) / catalog_size,
    }


def markdown_table(results: dict[str, dict]) -> str:
    """Tableau Markdown « approche × métriques » (même format que reports/picked_for_you.md)."""
    cols = [c for c in next(iter(results.values())) if c != "villageois évalués"]
    lines = ["| | " + " | ".join(cols) + " |", "|:--|" + "--:|" * len(cols)]
    for name, res in results.items():
        lines.append(f"| {name} | " + " | ".join(f"{res[c]:.4f}" for c in cols) + " |")
    return "\n".join(lines)
