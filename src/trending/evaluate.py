"""Feature 1 — comparaison des approches sur le protocole commun (src/evaluation.py).

  - « Populaire sur l'île » : mode `new` (produits que le villageois n'a jamais achetés) ;
  - « Vos produits habituels » : mode `repeat` (produits qu'il a déjà achetés).

Les réglages (fenêtre, nombre de commandes, demi-vie) sont choisis sur une validation
(l'avant-dernière commande, avec uniquement les commandes d'avant), jamais sur le test.

Lancement : python -m src.trending.evaluate
"""
from __future__ import annotations

import time

import pandas as pd

from src.data_loader import load_catalog, load_orders
from src.evaluation import K, evaluate, markdown_table, ndcg_at_k, relevant_items, temporal_split
from src.trending.scores import popularity, popularity_in_user_aisles, ranking, usual_scores

WINDOWS = (14, 28, 56, 91)  # jours, pour la popularité récente
LAST_N = (3, 5, 10, 20)  # commandes, pour « habituels récents »
HALF_LIVES = (2, 3, 5, 10, 20)  # commandes, pour la décroissance


def popular_rank_fn(orders: pd.DataFrame, method: str, **params):
    ranked = list(popularity(orders, method, **params).index)
    return lambda user_id, exclude: ranked


def aisles_rank_fn(orders: pd.DataFrame, catalog: pd.DataFrame):
    per_user = ranking(popularity_in_user_aisles(orders, catalog))
    fallback = list(popularity(orders, "buyers").index)
    return lambda user_id, exclude: per_user.get(user_id, []) + fallback


def usual_rank_fn(orders: pd.DataFrame, method: str, **params):
    per_user = ranking(usual_scores(orders, method, **params))
    return lambda user_id, exclude: per_user.get(user_id, [])


def paired_gain(rank_a, rank_b, train: pd.DataFrame, test: pd.DataFrame, mode: str, k: int = K) -> dict:
    """Écart de NDCG@K de B sur A, villageois par villageois (mêmes villageois, mêmes commandes).

    L'erreur standard du protocole compare deux moyennes comme si elles venaient de villageois
    différents ; ici, chaque villageois est comparé à lui-même, ce qui est plus juste pour
    décider si un gain est réel. Gain réel si |écart| > 2 erreurs standard appariées.
    """
    relevant = relevant_items(train, test, mode)
    bought = train.groupby("user_id")["product_id"].agg(set).to_dict()
    diffs = []
    for user_id, rel in relevant.items():
        exclude = bought.get(user_id, set()) if mode == "new" else set()
        top = lambda fn: list(dict.fromkeys(x for x in fn(user_id, exclude) if x not in exclude))[:k]
        diffs.append(ndcg_at_k(top(rank_b), rel, k) - ndcg_at_k(top(rank_a), rel, k))
    s = pd.Series(diffs)
    se = s.std(ddof=1) / len(s) ** 0.5
    return {"écart": s.mean(), "erreur standard": se, "réel": abs(s.mean()) > 2 * se,
            "mieux": (s > 0).mean(), "moins bien": (s < 0).mean()}


def best_on_validation(train: pd.DataFrame, mode: str, candidates: dict, catalog_size: int) -> str:
    """Nom de la meilleure variante (NDCG@K) sur la validation : avant-dernière commande."""
    fit, valid = temporal_split(train)
    scores = {name: evaluate(make(fit), fit, valid, catalog_size, mode=mode)[f"NDCG@{K}"]
              for name, make in candidates.items()}
    return max(scores, key=scores.get)


def main() -> None:
    started = time.perf_counter()
    orders, catalog = load_orders(), load_catalog()
    train, test = temporal_split(orders)
    n_items = len(catalog)

    # ------------------------------------------------------------------ populaire (mode new)
    recent = {f"{w} jours": (lambda d, w=w: popular_rank_fn(d, "recent_buyers", window_days=w)) for w in WINDOWS}
    window = best_on_validation(train, "new", recent, n_items)
    popular = {
        "Baseline : quantités vendues": popular_rank_fn(train, "volume"),
        "Nombre de commandes": popular_rank_fn(train, "orders"),
        "Villageois différents": popular_rank_fn(train, "buyers"),
        f"Villageois différents, {window} (tendance)": recent[window](train),
        "Villageois différents, dans ses rayons (contexte)": aisles_rank_fn(train, catalog),
    }
    popular_results = {name: evaluate(fn, train, test, n_items, mode="new") for name, fn in popular.items()}

    # ------------------------------------------------------------------ habituels (mode repeat)
    last_n = {f"{n} dernières commandes": (lambda d, n=n: usual_rank_fn(d, "last_n", n=n)) for n in LAST_N}
    decay = {f"demi-vie {h} commandes": (lambda d, h=h: usual_rank_fn(d, "decay", half_life=h)) for h in HALF_LIVES}
    best_n = best_on_validation(train, "repeat", last_n, n_items)
    best_h = best_on_validation(train, "repeat", decay, n_items)
    usual = {
        "Baseline : fréquence depuis toujours": usual_rank_fn(train, "frequency"),
        f"Fréquence sur les {best_n}": last_n[best_n](train),
        f"Fréquence avec {best_h}": decay[best_h](train),
    }
    usual_results = {name: evaluate(fn, train, test, n_items, mode="repeat") for name, fn in usual.items()}

    print(f"## Populaire sur l'île (mode new, K = {K}) — "
          f"{next(iter(popular_results.values()))['villageois évalués']} villageois évalués")
    print(markdown_table(popular_results))
    print(f"\nFenêtre de tendance choisie sur la validation : {window}")
    print(f"\n## Vos produits habituels (mode repeat, K = {K}) — "
          f"{next(iter(usual_results.values()))['villageois évalués']} villageois évalués")
    print(markdown_table(usual_results))
    print(f"\nRéglages choisis sur la validation : {best_n}, {best_h}")

    print("\n## Comparaisons appariées (NDCG@5, villageois par villageois)")
    print("| Comparaison | Écart | Erreur standard | Gain réel (> 2 ES) | Villageois mieux servis | Moins bien servis |")
    print("|:--|--:|--:|:-:|--:|--:|")
    pairs = [
        ("Villageois différents vs quantités vendues", popular, "Baseline : quantités vendues", "Villageois différents", "new"),
        ("Contexte (rayons) vs villageois différents", popular, "Villageois différents",
         "Villageois différents, dans ses rayons (contexte)", "new"),
        (f"Demi-vie vs fréquence depuis toujours", usual, "Baseline : fréquence depuis toujours",
         f"Fréquence avec {best_h}", "repeat"),
        (f"Demi-vie vs {best_n}", usual, f"Fréquence sur les {best_n}", f"Fréquence avec {best_h}", "repeat"),
    ]
    for label, group, a, b, mode in pairs:
        g = paired_gain(group[a], group[b], train, test, mode)
        print(f"| {label} | {g['écart']:+.4f} | {g['erreur standard']:.4f} | {'oui' if g['réel'] else 'non'} "
              f"| {g['mieux']:.1%} | {g['moins bien']:.1%} |")
    print(f"\nDurée totale : {time.perf_counter() - started:.1f} s")


if __name__ == "__main__":
    main()
