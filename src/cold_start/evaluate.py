"""Feature 5 — évaluation du cold start sur de nouveaux villageois simulés.

Le protocole commun (src/evaluation.py) évalue des villageois qui ont déjà tout leur
historique. Ici, on simule leur arrivée :
  - les villageois sont coupés en deux moitiés au hasard (graine fixe). Les popularités
    viennent d'une moitié, et l'autre moitié joue les nouveaux villageois, puis on inverse :
    personne n'est évalué avec des statistiques qui contiennent ses propres achats ;
  - un « nouveau » villageois n'a que ses `m` premières commandes (m = 0, 1, 2, 3, 5, 10),
    et on cherche à prédire sa commande suivante (tous ses produits : déjà achetés ou non) ;
  - ses allergènes et régimes déclarés sont respectés, comme en production.

Réglages (poids des rayons préférés, de l'historique, de la ressemblance) : choisis sur une
moitié et appliqués à l'autre (validation croisée), jamais sur les villageois mesurés.

Lancement : python -m src.cold_start.evaluate (environ 1 minute)
"""
from __future__ import annotations

import time

import numpy as np
import pandas as pd

from src.cold_start.scores import (cold_start_scores, favorite_mask, history_weights, popularity_vector,
                                   similarity_to_history)
from src.content_similarity import product_similarity
from src.data_loader import load_catalog, load_orders, load_users
from src.evaluation import K, ndcg_at_k, precision_at_k, recall_at_k
from src.recommend import DIET_LABELS, EDIBLE_CATEGORIES

STEPS = (0, 1, 2, 3, 5, 10)  # nombre de commandes déjà passées
FAV_WEIGHTS = (0.1, 0.25, 0.5, 1)  # 1 : tous les produits des rayons préférés passent devant
HIST_WEIGHTS = (0.5, 1, 2, 5, 10)  # > 1 : ce qui a été acheté passe devant les rayons préférés
SIM_WEIGHTS = (0.5, 1, 2)
SEED = 42


def _split(value) -> set:
    return set(value.split("|")) if isinstance(value, str) and value else set()


def allowed_mask(catalog: pd.DataFrame, allergens: set, diets: set) -> np.ndarray:
    """Mêmes règles que recommend.is_allowed, sans le stock (l'état du jour ne vaut pas pour le passé)."""
    mask = np.ones(len(catalog), bool)
    if allergens:
        mask &= catalog["allergens"].apply(lambda a: isinstance(a, str) and not (_split(a) & allergens)).to_numpy()
    if diets:
        labels = catalog["labels"].apply(_split)
        ok = labels.apply(lambda l: all(DIET_LABELS.get(d, {d}) & l for d in diets))
        mask &= (ok | ~catalog["category"].isin(EDIBLE_CATEGORIES)).to_numpy()
    return mask


def variants(pop, fav, hist, s2h, m: int) -> dict[str, np.ndarray]:
    """Toutes les approches comparées, avec chacun de leurs réglages possibles."""
    out = {"Baseline : populaire": pop,
           "Rayons préférés d'abord": cold_start_scores(pop, fav, fav_weight=1)}
    out.update({f"fav|{w}": cold_start_scores(pop, fav, fav_weight=w) for w in FAV_WEIGHTS})
    if m:
        out.update({f"hist|{h}": cold_start_scores(pop, fav, hist, fav_weight=0, hist_weight=h) for h in HIST_WEIGHTS})
        out["Historique + rayons préférés d'abord"] = cold_start_scores(pop, fav, hist, fav_weight=1, hist_weight=10)
        out.update({f"sim|{s}": cold_start_scores(pop, fav, hist, fav_weight=0, hist_weight=10,
                                                  sim_to_hist=s2h, sim_weight=s) for s in SIM_WEIGHTS})
    return out


def run() -> pd.DataFrame:
    """Une ligne par (moitié, villageois, m, variante) : NDCG, précision, rappel, top 5."""
    orders, users = load_orders(), load_users().set_index("user_id")
    catalog = load_catalog().sort_values("id").reset_index(drop=True)
    ids = catalog["id"].to_numpy()
    sim = product_similarity(catalog)
    villagers = np.array(sorted(orders["user_id"].unique()))
    half = dict(zip(villagers, np.random.default_rng(SEED).permutation(len(villagers)) % 2))

    rows = []
    for fold in (0, 1):
        pop = popularity_vector(orders[orders["user_id"].map(half) != fold], ids)
        for user_id, history in orders[orders["user_id"].map(half) == fold].groupby("user_id"):
            prefs = users.loc[user_id] if user_id in users.index else {}
            fav = favorite_mask(catalog, _split(prefs.get("favorite_categories"))).astype(float)
            allowed = allowed_mask(catalog, _split(prefs.get("declared_allergens")), _split(prefs.get("declared_diets")))
            for m in STEPS:
                target = history[history["order_number"] == m + 1]
                if target.empty:
                    continue
                relevant = set(target["product_id"])
                hist = history_weights(history[history["order_number"] <= m], ids)
                s2h = similarity_to_history(sim, hist)
                for name, score in variants(pop, fav, hist, s2h, m).items():
                    top = list(ids[np.argsort(-np.where(allowed, score, -np.inf), kind="stable")[:K]])
                    rows.append((fold, user_id, m, name, ndcg_at_k(top, relevant), precision_at_k(top, relevant),
                                 recall_at_k(top, relevant), bool(fav.any()), top))
    return pd.DataFrame(rows, columns=["fold", "user_id", "m", "variant", "ndcg", "precision", "recall",
                                       "has_favorites", "top"])


def cross_fit(results: pd.DataFrame, family: str, steps) -> tuple[pd.DataFrame, dict]:
    """Pour chaque moitié, garde le réglage qui fait le mieux sur l'AUTRE moitié."""
    rows = results[results["variant"].str.startswith(family + "|") & results["m"].isin(steps)]
    means = rows.groupby(["fold", "variant"])["ndcg"].mean()
    chosen = {fold: means.loc[1 - fold].idxmax() for fold in (0, 1)}
    keep = np.zeros(len(results), bool)
    for fold, variant in chosen.items():
        keep |= ((results["fold"] == fold) & (results["variant"] == variant)).to_numpy()
    picked = results[keep].copy()
    return picked, {fold: v.split("|")[1] for fold, v in chosen.items()}


def paired(results: pd.DataFrame, a: str, b: str, m: int, mask=None) -> dict:
    """Écart de NDCG@K de B sur A, villageois par villageois. Gain réel si > 2 erreurs standard."""
    rows = results[results["m"] == m]
    if mask is not None:
        rows = rows[mask(rows)]
    pivot = rows.pivot_table(index="user_id", columns="variant", values="ndcg")
    d = pivot[b] - pivot[a]
    se = d.std(ddof=1) / len(d) ** 0.5
    return {"écart": d.mean(), "es": se, "réel": abs(d.mean()) > 2 * se, "n": len(d),
            "mieux": (d > 0).mean(), "moins": (d < 0).mean()}


def main() -> None:
    started = time.perf_counter()
    results = run()
    n_items = len(load_catalog())

    fav, fav_w = cross_fit(results, "fav", [0])
    hist, hist_w = cross_fit(results, "hist", [m for m in STEPS if m])
    sim, sim_w = cross_fit(results, "sim", [m for m in STEPS if m])
    fav["variant"] = "Rayons préférés, poids choisi sur la validation"
    hist["variant"] = "Historique, puis populaire"
    sim["variant"] = "Historique, puis populaire + ressemblance"
    named = results[~results["variant"].str.contains(r"\|")]
    table = pd.concat([named, fav, hist, sim], ignore_index=True)

    order = ["Baseline : populaire", "Rayons préférés d'abord", "Rayons préférés, poids choisi sur la validation",
             "Historique + rayons préférés d'abord", "Historique, puis populaire",
             "Historique, puis populaire + ressemblance"]
    curve = table.pivot_table(index="variant", columns="m", values="ndcg").reindex(order)
    counts = table[table["variant"] == order[0]].groupby("m").size()

    print(f"Réglages choisis (moitié 0 / moitié 1) : rayons préférés ×{fav_w[0]} / ×{fav_w[1]}, "
          f"historique ×{hist_w[0]} / ×{hist_w[1]}, ressemblance ×{sim_w[0]} / ×{sim_w[1]}\n")
    print(f"## Qualité selon le nombre de commandes déjà passées (NDCG@{K})")
    print("| Approche | " + " | ".join(f"{m} commande{'s' if m > 1 else ''}" for m in curve.columns) + " |")
    print("|:--|" + "--:|" * len(curve.columns))
    for name, row in curve.iterrows():
        print(f"| {name} | " + " | ".join("—" if pd.isna(v) else f"{v:.4f}" for v in row) + " |")
    print("| Villageois évalués | " + " | ".join(str(counts[m]) for m in curve.columns) + " |")

    print(f"\n## Nouveau villageois, 0 commande (K = {K})")
    print(f"| Approche | P@{K} | R@{K} | NDCG@{K} | ± NDCG@{K} | Couverture |")
    print("|:--|--:|--:|--:|--:|--:|")
    for name in order[:3]:
        r = table[(table["m"] == 0) & (table["variant"] == name)]
        coverage = len(set().union(*r["top"].map(set))) / n_items
        print(f"| {name} | {r['precision'].mean():.4f} | {r['recall'].mean():.4f} | {r['ndcg'].mean():.4f} | "
              f"{r['ndcg'].std(ddof=0) / len(r) ** 0.5:.4f} | {coverage:.4f} |")

    print(f"\n## Comparaisons appariées (NDCG@{K}, villageois par villageois)")
    print("| Comparaison | Commandes | Villageois | Écart | Erreur standard | Gain réel (> 2 ES) | Mieux servis | Moins bien |")
    print("|:--|--:|--:|--:|--:|:-:|--:|--:|")
    with_fav = lambda rows: rows["has_favorites"]
    checks = [
        ("Rayons d’abord vs populaire", order[0], order[1], 0, None),
        ("Rayons d’abord vs populaire, villageois avec rayons déclarés", order[0], order[1], 0, with_fav),
        ("Poids choisi vs rayons d’abord", order[1], order[2], 0, None),
        ("Historique vs rayons d’abord seuls", order[1], order[4], 1, None),
        ("Sans les rayons préférés une fois l'historique là", order[3], order[4], 1, None),
        ("Sans les rayons préférés une fois l'historique là", order[3], order[4], 3, None),
        ("Ressemblance en plus", order[4], order[5], 1, None),
        ("Ressemblance en plus", order[4], order[5], 3, None),
    ]
    for label, a, b, m, mask in checks:
        g = paired(table, a, b, m, mask)
        print(f"| {label} | {m} | {g['n']} | {g['écart']:+.4f} | {g['es']:.4f} | {'oui' if g['réel'] else 'non'} "
              f"| {g['mieux']:.1%} | {g['moins']:.1%} |")
    print(f"\nDurée totale : {time.perf_counter() - started:.1f} s")


if __name__ == "__main__":
    main()
