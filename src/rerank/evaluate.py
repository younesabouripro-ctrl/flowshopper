"""Recherche réordonnée (POST /search/rerank) — évaluation sur des recherches simulées.

Le site envoie tous les résultats d'une recherche (500 au plus), triés par rayon puis par nom,
et le service les remet dans l'ordre le plus probable pour le villageois (CONTRACT.md §5, D-24).

Protocole (même split que src/evaluation.py) :
  - la dernière commande de chaque villageois est le test, les précédentes son historique ;
  - pour chaque villageois, on simule des recherches qui mènent à un produit de sa commande
    test, comme le ferait le site (`LIKE %q%` sur le nom, la marque et le sous-rayon) :
      * « rayon » : le sous-rayon du produit (« Bakery ») ;
      * « mot » : le type de produit, dernier mot du nom sans marque ni taille (« Baguette ») ;
      * « marque » : la marque du produit ;
  - pertinents : les produits de sa commande test présents dans les résultats ;
  - deux scénarios : « commande suivante » (produits tirés de toute la commande test) et
    « produit jamais acheté » (seulement ceux qu'il n'avait jamais pris).
Métriques : NDCG@10, rang réciproque du premier produit pertinent (MRR), part trouvée sur la
première page du site (24 produits). Moyenne par recherche, puis par villageois.

Le poids de l'historique est choisi sur une moitié des villageois et appliqué à l'autre.
Chaque choix est vérifié par une comparaison appariée (gain réel si > 2 erreurs standard).

Lancement : python -m src.rerank.evaluate (environ 1 minute)
"""
from __future__ import annotations

import re
import time

import numpy as np
import pandas as pd

from src.cold_start.evaluate import allowed_mask
from src.cold_start.scores import cold_start_scores, favorite_mask, history_weights, popularity_vector
from src.data_loader import load_catalog, load_orders, load_users
from src.evaluation import ndcg_at_k, temporal_split

K = 10
PAGE = 24  # produits par page sur le site
MAX_RESULTS = 500  # le site envoie 500 résultats au plus (D-24)
QUERIES_PER_TYPE = 3  # recherches simulées par villageois et par type
HIST_WEIGHTS = (1, 2, 5, 10)
AISLE_WEIGHTS = (0.25, 0.5, 1)
SEED = 42


def _split(value) -> set:
    return set(value.split("|")) if isinstance(value, str) and value else set()


def product_word(name: str, brand: str) -> str:
    """Type de produit : « Coral Bay Gourmet Brioche loaf 400 g » -> « loaf »."""
    generic = (name[len(brand):] if name.startswith(brand) else name).strip()
    words = re.sub(r"\s*\d.*$", "", generic).split()
    return words[-1] if words else generic


def search_results(haystack: np.ndarray, site_rank: np.ndarray, query: str) -> np.ndarray:
    """Indices des produits trouvés par le site, dans son ordre (rayon, sous-rayon, nom)."""
    q = query.lower()
    found = np.flatnonzero([q in h for h in haystack])
    return found[np.argsort(site_rank[found], kind="stable")][:MAX_RESULTS]


def aisle_affinity(hist: np.ndarray, aisle_index: np.ndarray) -> np.ndarray:
    """Part de l'historique dans le sous-rayon de chaque produit (entre 0 et 1)."""
    per_aisle = np.bincount(aisle_index, weights=hist)
    return (per_aisle / per_aisle.max())[aisle_index] if per_aisle.max() else np.zeros(len(hist))


def variants(pop, fav, hist, aff, site) -> dict[str, np.ndarray]:
    """Scores de chaque approche (plus grand = plus haut), sur tout le catalogue."""
    out = {"Ordre du site (rayon, nom)": site,
           "Populaire": pop,
           "Sans historique : rayons préférés d'abord": cold_start_scores(pop, fav, fav_weight=1)}
    out.update({f"hist|{w}": cold_start_scores(pop, fav, hist, fav_weight=0, hist_weight=w) for w in HIST_WEIGHTS})
    out.update({f"aff|{a}": cold_start_scores(pop, fav, hist, fav_weight=0, hist_weight=10) + a * aff
                for a in AISLE_WEIGHTS})
    out["Historique + rayons préférés"] = cold_start_scores(pop, fav, hist, fav_weight=0.5, hist_weight=10)
    return out


def run() -> pd.DataFrame:
    """Une ligne par (villageois, scénario, type de recherche, variante) : moyennes de ses recherches."""
    orders, users = load_orders(), load_users().set_index("user_id")
    catalog = load_catalog().sort_values("id").reset_index(drop=True)
    ids = catalog["id"].to_numpy()
    site_rank = np.empty(len(ids))
    site_rank[catalog.sort_values(["category", "subcategory", "name"]).index.to_numpy()] = np.arange(len(ids))
    haystack = (catalog["name"] + " " + catalog["brand"] + " " + catalog["subcategory"]).str.lower().to_numpy()
    words = np.array([product_word(n, b) for n, b in zip(catalog["name"], catalog["brand"])])
    _, aisle_index = np.unique(catalog["subcategory"], return_inverse=True)
    position = {p: i for i, p in enumerate(ids)}

    train, test = temporal_split(orders)
    pop = popularity_vector(train, ids)
    history_of = dict(tuple(train.groupby("user_id")))
    villagers = np.array(sorted(history_of))
    half = dict(zip(villagers, np.random.default_rng(SEED).permutation(len(villagers)) % 2))
    rng = np.random.default_rng(SEED)

    rows = []
    for user_id, target in test.groupby("user_id"):
        if user_id not in history_of:
            continue
        prefs = users.loc[user_id] if user_id in users.index else {}
        hist = history_weights(history_of[user_id], ids)
        fav = favorite_mask(catalog, _split(prefs.get("favorite_categories"))).astype(float)
        allowed = allowed_mask(catalog, _split(prefs.get("declared_allergens")), _split(prefs.get("declared_diets")))
        scores = variants(pop, fav, hist, aisle_affinity(hist, aisle_index), -site_rank)
        bought = sorted({position[p] for p in target["product_id"] if p in position})
        new = [i for i in bought if hist[i] == 0]

        for scenario, pool in (("next", bought), ("new", new)):
            relevant = set(pool)
            for qtype, text in (("rayon", catalog["subcategory"].to_numpy()), ("mot", words),
                                ("marque", catalog["brand"].to_numpy())):
                if not pool:
                    continue
                per_variant = {}
                for p in rng.choice(pool, min(QUERIES_PER_TYPE, len(pool)), replace=False):
                    found = search_results(haystack, site_rank, text[p])
                    rel = relevant & set(found)
                    if len(found) < 2 or not rel:
                        continue
                    for name, score in scores.items():
                        s = score[found]
                        if name != "Ordre du site (rayon, nom)":  # comme en production
                            s = np.where(allowed[found], s, s - 1e6)
                        order = found[np.argsort(-s, kind="stable")]
                        first = int(np.flatnonzero(np.isin(order, list(rel)))[0]) + 1
                        hits = np.isin(order[:PAGE], list(rel)).sum() / len(rel)
                        per_variant.setdefault(name, []).append((ndcg_at_k(list(order), rel, K), 1 / first, hits))
                for name, values in per_variant.items():
                    ndcg, rr, page = np.mean(values, axis=0)
                    rows.append((half[user_id], user_id, scenario, qtype, name, ndcg, rr, page))
    return pd.DataFrame(rows, columns=["fold", "user_id", "scenario", "qtype", "variant", "ndcg", "mrr", "page"])


def cross_fit(results: pd.DataFrame, family: str) -> tuple[pd.DataFrame, dict]:
    """Pour chaque moitié, garde le réglage qui fait le mieux (scénario « next ») sur l'AUTRE moitié."""
    rows = results[results["variant"].str.startswith(family + "|") & (results["scenario"] == "next")]
    means = rows.groupby(["fold", "variant"])["ndcg"].mean()
    chosen = {fold: means.loc[1 - fold].idxmax() for fold in (0, 1)}
    keep = np.zeros(len(results), bool)
    for fold, variant in chosen.items():
        keep |= ((results["fold"] == fold) & (results["variant"] == variant)).to_numpy()
    return results[keep].copy(), {fold: v.split("|")[1] for fold, v in chosen.items()}


def paired(results: pd.DataFrame, a: str, b: str, scenario: str) -> dict:
    """Écart de NDCG@K de B sur A, villageois par villageois (tous types de recherche confondus)."""
    rows = results[results["scenario"] == scenario]
    per_user = rows.groupby(["user_id", "variant"])["ndcg"].mean().unstack()
    d = (per_user[b] - per_user[a]).dropna()
    se = d.std(ddof=1) / len(d) ** 0.5
    return {"écart": d.mean(), "es": se, "réel": abs(d.mean()) > 2 * se, "n": len(d),
            "mieux": (d > 0).mean(), "moins": (d < 0).mean()}


ORDER = ["Ordre du site (rayon, nom)", "Populaire", "Sans historique : rayons préférés d'abord",
         "Historique, puis populaire", "Historique + rayons préférés", "Historique + affinité de rayon"]
SCENARIOS = {"next": "commande suivante", "new": "produit jamais acheté"}


def main() -> None:
    started = time.perf_counter()
    results = run()
    hist, hist_w = cross_fit(results, "hist")
    aff, aff_w = cross_fit(results, "aff")
    hist["variant"], aff["variant"] = ORDER[3], ORDER[5]
    table = pd.concat([results[~results["variant"].str.contains(r"\|")], hist, aff], ignore_index=True)
    per_user = table.groupby(["scenario", "variant", "user_id"])[["ndcg", "mrr", "page"]].mean()

    print(f"Réglages choisis (moitié 0 / moitié 1) : historique ×{hist_w[0]} / ×{hist_w[1]}, "
          f"affinité de rayon ×{aff_w[0]} / ×{aff_w[1]}\n")
    for scenario, label in SCENARIOS.items():
        means = per_user.loc[scenario].groupby("variant").mean().reindex(ORDER)
        n = per_user.loc[(scenario, ORDER[0])].shape[0]
        print(f"## Scénario « {label} » ({n} villageois)")
        print(f"| Approche | NDCG@{K} | MRR | Trouvés en page 1 |")
        print("|:--|--:|--:|--:|")
        for name, row in means.iterrows():
            print(f"| {name} | {row['ndcg']:.4f} | {row['mrr']:.4f} | {row['page']:.1%} |")
        by_type = table[table["scenario"] == scenario].pivot_table(index="variant", columns="qtype", values="ndcg")
        print(f"\nNDCG@{K} par type de recherche :")
        print("| Approche | Rayon | Mot | Marque |\n|:--|--:|--:|--:|")
        for name, row in by_type.reindex(ORDER).iterrows():
            print(f"| {name} | {row['rayon']:.4f} | {row['mot']:.4f} | {row['marque']:.4f} |")
        print()

    print(f"## Comparaisons appariées (NDCG@{K}, villageois par villageois)")
    print("| Comparaison | Scénario | Villageois | Écart | Erreur standard | Gain réel (> 2 ES) | Mieux servis | Moins bien |")
    print("|:--|:--|--:|--:|--:|:-:|--:|--:|")
    checks = [("Populaire vs ordre du site", ORDER[0], ORDER[1], "next"),
              ("Rayons préférés d'abord vs populaire (sans historique)", ORDER[1], ORDER[2], "next"),
              ("Historique vs populaire", ORDER[1], ORDER[3], "next"),
              ("Historique vs populaire", ORDER[1], ORDER[3], "new"),
              ("Historique vs ordre du site", ORDER[0], ORDER[3], "new"),
              ("Rayons préférés en plus de l'historique", ORDER[3], ORDER[4], "next"),
              ("Affinité de rayon en plus de l'historique", ORDER[3], ORDER[5], "next"),
              ("Affinité de rayon en plus de l'historique", ORDER[3], ORDER[5], "new")]
    for label, a, b, scenario in checks:
        g = paired(table, a, b, scenario)
        print(f"| {label} | {SCENARIOS[scenario]} | {g['n']} | {g['écart']:+.4f} | {g['es']:.4f} | "
              f"{'oui' if g['réel'] else 'non'} | {g['mieux']:.1%} | {g['moins']:.1%} |")
    print(f"\nDurée totale : {time.perf_counter() - started:.1f} s")


if __name__ == "__main__":
    main()
