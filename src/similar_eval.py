"""Évalue la feature 3 (produits similaires) et écrit reports/similar.md.

Lancer : python -m src.similar_eval

Deux mesures, car « similaire » n'a pas de bonne réponse unique :
  1. Mesure chiffrée, protocole commun (src/evaluation.py) : la similarité sert à
     recommander à un villageois des produits qu'il n'a jamais achetés, à partir de ce qu'il
     a acheté. On regarde si ses nouveaux achats de la commande test sont dans le top 5.
  2. Contrôles sur le catalogue entier et vérification à la main sur des produits de
     référence (présentés à la soutenance).
"""
from pathlib import Path

import numpy as np
import pandas as pd

from src.evaluation import K, evaluate, markdown_table, temporal_split
from src.recommend import _data, _profile
from src.similar import MODES, WEIGHTS, _base_name, combine, component_matrices, family_key, similar

REPORT = Path(__file__).resolve().parent.parent / "reports" / "similar.md"
VARIANTS = {
    "Combinaison équilibrée (texte 40 %, prix/nutrition 40 %)": {"text": 0.40, "numeric": 0.40, "labels": 0.10, "subcategory": 0.10},
    "Combinaison texte 55 %": {"text": 0.55, "numeric": 0.25, "labels": 0.10, "subcategory": 0.10},
    "Combinaison texte 80 %": {"text": 0.80, "numeric": 0.10, "labels": 0.05, "subcategory": 0.05},
    "Combinaison texte 90 %": {"text": 0.90, "numeric": 0.05, "labels": 0.00, "subcategory": 0.05},
}
CHOSEN = next(name for name, w in VARIANTS.items() if w == WEIGHTS)  # la combinaison livrée dans src/similar.py
REFERENCES = {"Baguette": "FS-0001", "Riz arborio": "FS-0295", "Mozzarella": None, "Shampooing": None, "Eau plate": None}


def profile_ranker(sim: np.ndarray, train: pd.DataFrame, items: list[str]):
    """Score d'un produit pour un villageois = somme de ses ressemblances avec ses achats."""
    col = {pid: j for j, pid in enumerate(items)}
    users = sorted(train["user_id"].unique())
    row = {u: i for i, u in enumerate(users)}
    counts = np.zeros((len(users), len(items)))
    for u, p, q in train[["user_id", "product_id", "quantity"]].itertuples(index=False):
        counts[row[u], col[p]] += q
    scores = np.log1p(counts) @ sim

    def rank(user_id: str, exclude: set) -> list[str]:
        s = scores[row[user_id]].copy()
        s[[col[p] for p in exclude if p in col]] = -np.inf
        return [items[j] for j in np.argsort(-s)[:50]]
    return rank


def popularity_ranker(train: pd.DataFrame):
    ranking = list(train.groupby("product_id")["user_id"].nunique().sort_values(ascending=False).index)
    return lambda user_id, exclude: ranking


def catalog_checks(catalog: pd.DataFrame) -> dict:
    family = family_key(catalog).to_numpy()
    base = catalog.apply(_base_name, axis=1).to_numpy()
    size = catalog["size"].to_numpy()
    index = {pid: i for i, pid in enumerate(catalog["id"])}
    out = {"same_family": 0, "same_subcategory": 0, "total": 0, "empty": 0}
    for mode in MODES:
        for pid in catalog["id"]:
            recs = similar(pid, 5, None, mode)
            out["empty"] += not recs
            for r in recs:
                out["total"] += 1
                a, b = index[r["product_id"]], index[pid]
                same = family[a] == family[b] or (base[a] == base[b] and (mode == "similar" or size[a] != size[b]))
                out["same_family"] += bool(same)
                out["same_subcategory"] += catalog.iloc[index[r["product_id"]]]["subcategory"] == catalog.iloc[index[pid]]["subcategory"]
    return out


def allergen_check(catalog: pd.DataFrame, users: pd.DataFrame) -> tuple[int, int, int]:
    """Pour chaque villageois qui a déclaré une allergie : 20 produits, 2 modes. Violations attendues : 0."""
    by_id = catalog.set_index("id")
    rng = np.random.default_rng(0)
    checked, violations, unknown = 0, 0, 0
    for user_id in users.index[users["declared_allergens"].notna()]:
        allergens, _ = _profile(user_id)
        for pid in rng.choice(catalog["id"], 20, replace=False):
            for mode in MODES:
                for r in similar(pid, 5, user_id, mode):
                    checked += 1
                    value = by_id.loc[r["product_id"], "allergens"]
                    unknown += pd.isna(value)
                    violations += (not pd.isna(value)) and bool(set(value.split("|")) & allergens)
    return checked, violations, unknown


def main() -> None:
    orders, catalog, users = _data()
    items = list(catalog["id"])
    train, test = temporal_split(orders)

    results = {"Baseline : produits les plus achetés": evaluate(popularity_ranker(train), train, test, len(items))}
    parts = component_matrices(catalog)
    results["Texte seul (TF-IDF)"] = evaluate(profile_ranker(parts["text"], train, items), train, test, len(items))
    results["Numérique seul (nutrition, Nutri-Score, prix par unité)"] = evaluate(
        profile_ranker(parts["numeric"], train, items), train, test, len(items))
    for name, weights in VARIANTS.items():
        results[name] = evaluate(profile_ranker(combine(parts, weights), train, items), train, test, len(items))

    checks = catalog_checks(catalog)
    checked, violations, unknown = allergen_check(catalog, users)
    allergic = users.index[users["declared_allergens"].notna()][0]
    silent = {}  # produits sans aucune suggestion pour un villageois allergique, par catégorie
    for _, p in catalog.iterrows():
        if not similar(p["id"], 5, allergic, "similar"):
            silent[p["category"]] = silent.get(p["category"], 0) + 1
    totals = catalog["category"].value_counts()
    silent_text = ", ".join(f"{c} {silent.get(c, 0)}/{totals[c]}" for c in totals.index)
    base = results["Baseline : produits les plus achetés"]
    chosen = results[CHOSEN]
    text_only = results["Texte seul (TF-IDF)"]
    ndcg, se = f"NDCG@{K}", f"± NDCG@{K}"
    indistinct = abs(chosen[ndcg] - base[ndcg]) < 2 * (chosen[se] ** 2 + base[se] ** 2) ** 0.5

    ref = ["## Vérification à la main sur des produits de référence", ""]
    names = {"Mozzarella": "Mozzarella", "Shampooing": "Shampoo for normal hair", "Eau plate": "Still water"}
    for label, pid in REFERENCES.items():
        if pid is None:
            pid = catalog[catalog["name"].str.contains(names[label])]["id"].iloc[0]
        target = catalog.set_index("id").loc[pid, "name"]
        ref += [f"**{label}** : {target} ({pid})", ""]
        for mode in MODES:
            ref.append(f"- mode `{mode}` :")
            ref += [f"  - {r['name']} — {r['reason']}" for r in similar(pid, 3, None, mode)] or ["  - (aucune suggestion)"]
        ref.append("")

    lines = [
        "# Feature 3 — Produits similaires",
        "",
        "## Protocole",
        f"Protocole commun (`src/evaluation.py`, split provisoire D-15) : dernière commande de chaque villageois en test. "
        f"Candidats et pertinents : produits jamais achetés par le villageois. K = {K}. "
        f"{base['villageois évalués']} villageois évalués.",
        "",
        "La similarité (qui ne regarde que le catalogue) sert ici à recommander : le score d'un produit pour un "
        "villageois est la somme de ses ressemblances avec ce qu'il a déjà acheté. C'est une mesure indirecte : "
        "« similaire » n'a pas de bonne réponse unique, c'est pourquoi elle est complétée par les contrôles ci-dessous.",
        "",
        "## Résultats",
        markdown_table(results),
        "",
        "## Analyse",
        f"- Approche choisie : **{CHOSEN}** (NDCG@{K} = {chosen[ndcg]:.4f} ± {chosen[se]:.4f}). "
        f"Baseline : {base[ndcg]:.4f} ± {base[se]:.4f}. Texte seul : {text_only[ndcg]:.4f} ± {text_only[se]:.4f}.",
        ("- Sur la mesure d'achat, elle n'est **pas distinguable de la baseline** (écart inférieur à deux erreurs standard) : "
         "un contenu seul prédit mal les achats de découverte, c'est le rôle de la feature 4 (collaborative). "
         "La feature 3 est jugée sur la qualité des alternatives (contrôles ci-dessous), pas sur la prédiction d'achat."
         if indistinct else "- Sur la mesure d'achat, elle se distingue de la baseline."),
        f"- Ajouter du prix et de la nutrition au texte dégrade la mesure : le poids du texte passe de 90 % à 40 % et le "
        f"NDCG@{K} de {chosen[ndcg]:.4f} à {results[list(VARIANTS)[0]][ndcg]:.4f}. Les villageois achètent par type de produit, pas "
        f"par proximité de prix. Les 5 % de prix/nutrition servent à départager des produits de même texte, et alimentent les raisons.",
        f"- Couverture du catalogue : {chosen['Couverture']:.1%} contre {base['Couverture']:.1%} pour la baseline : "
        f"les suggestions ne sont pas les mêmes pour tout le monde.",
        "",
        "## Contrôles sur le catalogue entier (896 produits × 2 modes, k = 5)",
        f"- Même produit suggéré (autre taille, ou autre marque en mode similar) : **{checks['same_family']}** sur {checks['total']} suggestions.",
        f"- Suggestions dans le même rayon : {checks['same_subcategory'] / checks['total']:.1%} "
        f"(100 % imposé en mode `replace`).",
        f"- Produits sans aucune suggestion (on préfère se taire) : {checks['empty']} sur {2 * len(catalog)}.",
        f"- Allergènes : {checked} suggestions vérifiées pour les villageois qui ont déclaré une allergie, "
        f"**{violations} contenant un allergène déclaré**, {unknown} aux allergènes non renseignés "
        f"(doit rester 0, règle D-07).",
        f"- Conséquence de D-07 pour un villageois allergique ({allergic}) : produits SANS aucune suggestion, par catégorie : "
        f"{silent_text}. Le champ allergènes est vide pour 100 % des rayons ménage, soins et animaux, donc tout le "
        f"non-alimentaire est écarté. À discuter en équipe (décision à consigner dans DECISIONS.md).",
        "",
    ] + ref
    REPORT.parent.mkdir(exist_ok=True)
    REPORT.write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
