"""Feature 1 — Populaire sur l'île et produits habituels : les scores de chaque approche.

Aucun apprentissage : des comptages sur l'historique. Toutes les fonctions reçoivent
uniquement les commandes autorisées (l'entraînement en évaluation, tout l'historique en
production) : rien ne peut fuiter de la commande à prédire.

Deux questions du sujet, tranchées par la mesure (reports/trending_usual.md) :
  - populaire = beaucoup achetés, ou achetés par beaucoup de villageois différents ?
  - habituel = acheté souvent depuis toujours, ou souvent ces derniers temps ?
"""
from __future__ import annotations

import pandas as pd

# --------------------------------------------------------------------------- populaire

POPULARITY_METHODS = ("volume", "orders", "buyers", "recent_buyers")


def popularity(orders: pd.DataFrame, method: str = "buyers", window_days: int = 28) -> pd.Series:
    """Score de popularité par produit, du plus au moins populaire.

    - volume        : quantités vendues (un gros acheteur pèse beaucoup) ;
    - orders        : nombre de commandes qui contiennent le produit ;
    - buyers        : nombre de villageois différents qui l'ont acheté ;
    - recent_buyers : villageois différents sur les `window_days` derniers jours (tendance).
    """
    if method == "volume":
        score = orders.groupby("product_id")["quantity"].sum()
    elif method == "orders":
        score = orders.groupby("product_id")["order_id"].nunique()
    elif method == "buyers":
        score = orders.groupby("product_id")["user_id"].nunique()
    elif method == "recent_buyers":
        start = orders["order_date"].max() - pd.Timedelta(days=window_days)
        score = orders[orders["order_date"] > start].groupby("product_id")["user_id"].nunique()
    else:
        raise ValueError(f"méthode inconnue : {method} (valeurs : {', '.join(POPULARITY_METHODS)})")
    # à égalité, ordre stable par identifiant : deux exécutions donnent la même liste
    return score.rename("score").reset_index().sort_values(["score", "product_id"], ascending=[False, True]) \
        .set_index("product_id")["score"]


def popularity_in_user_aisles(orders: pd.DataFrame, catalog: pd.DataFrame) -> pd.DataFrame:
    """Popularité par contexte : les produits populaires des rayons où le villageois achète.

    score(villageois, produit) = acheteurs distincts du produit × part des achats du villageois
    dans le sous-rayon du produit. Renvoie (user_id, product_id, score).
    """
    subcat = catalog.set_index("id")["subcategory"]
    lines = orders.assign(subcategory=orders["product_id"].map(subcat))
    share = lines.groupby(["user_id", "subcategory"]).size()
    share = (share / share.groupby(level="user_id").transform("sum")).rename("share").reset_index()
    pop = popularity(orders, "buyers").rename("pop").reset_index()
    pop["subcategory"] = pop["product_id"].map(subcat)
    table = share.merge(pop, on="subcategory")
    table["score"] = table["share"] * table["pop"]
    return table[["user_id", "product_id", "score"]]


# --------------------------------------------------------------------------- habituels

USUAL_METHODS = ("frequency", "last_n", "decay")


def order_ages(orders: pd.DataFrame) -> pd.DataFrame:
    """Ajoute `age` : 0 pour la dernière commande du villageois, 1 pour l'avant-dernière…

    Mesurer l'ancienneté en commandes plutôt qu'en jours compare équitablement un villageois
    qui commande chaque semaine et un autre qui commande chaque mois.
    """
    last = orders.groupby("user_id")["order_number"].transform("max")
    return orders.assign(age=last - orders["order_number"])


def usual_scores(orders: pd.DataFrame, method: str = "frequency", n: int = 10,
                 half_life: float = 5.0) -> pd.DataFrame:
    """Score « habituel » de chaque produit déjà acheté, par villageois.

    - frequency : nombre de commandes qui contiennent le produit, depuis toujours ;
    - last_n    : nombre de commandes qui le contiennent parmi les `n` dernières ;
    - decay     : chaque commande compte 0,5 ** (age / half_life) : une commande vieille de
                  `half_life` commandes compte moitié moins que la dernière.

    Renvoie (user_id, product_id, score, n_orders, n_recent, recent_window) ; les deux dernières
    colonnes servent à écrire la raison (« Dans 8 de vos 10 dernières commandes. »).
    """
    if method not in USUAL_METHODS:
        raise ValueError(f"méthode inconnue : {method} (valeurs : {', '.join(USUAL_METHODS)})")
    lines = order_ages(orders).drop_duplicates(["user_id", "order_number", "product_id"])
    lines = lines.assign(recent=lines["age"] < n, weight=0.5 ** (lines["age"] / half_life))
    table = lines.groupby(["user_id", "product_id"]).agg(
        n_orders=("order_number", "size"),
        n_recent=("recent", "sum"),
        decay=("weight", "sum"),
        last_age=("age", "min"),
    ).reset_index()
    total = lines.groupby("user_id")["order_number"].nunique().rename("total_orders")
    table = table.merge(total, on="user_id")
    table["recent_window"] = table["total_orders"].clip(upper=n)

    # Départage : à score égal, le produit acheté le plus récemment passe devant
    tie = 1 / (2 + table["last_age"])  # < 0,5 : ne change jamais l'ordre de deux scores entiers différents
    base = {"frequency": table["n_orders"], "last_n": table["n_recent"], "decay": table["decay"]}[method]
    table["score"] = base + (tie * 1e-3 if method == "decay" else tie)
    table = table[table["score"] > (0.5 if method == "last_n" else 0)]  # last_n : rien de récent = pas habituel
    return table[["user_id", "product_id", "score", "n_orders", "n_recent", "recent_window", "total_orders"]]


def ranking(table: pd.DataFrame) -> dict[str, list[str]]:
    """{user_id: [product_id du meilleur au moins bon]} à partir d'un tableau de scores."""
    table = table.sort_values(["user_id", "score", "product_id"], ascending=[True, False, True])
    return table.groupby("user_id")["product_id"].agg(list).to_dict()
