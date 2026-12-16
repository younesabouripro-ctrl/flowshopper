"""Feature 2 — Buy it again : comparaison des approches sur le protocole commun.

Mode « repeat » de src/evaluation.py. Le seuil de confiance est choisi sur une
validation (modèle entraîné sur l'antépénultième commande, mesuré sur
l'avant-dernière), jamais sur le test.

Lancement : python -m src.buy_again.evaluate
"""
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from src.buy_again.build_dataset import FEATURES, build_examples
from src.data_loader import load_catalog, load_orders
from src.evaluation import evaluate, markdown_table, temporal_split

THRESHOLDS = (0.1, 0.2, 0.3, 0.4, 0.5, 0.6)


def examples_for(orders: pd.DataFrame, offset: int) -> pd.DataFrame:
    """Cible = commande de rang (dernière - offset), historique = commandes d'avant."""
    last = orders.groupby("user_id")["order_number"].transform("max")
    return build_examples(orders[orders["order_number"] < last - offset],
                          orders[orders["order_number"] == last - offset])


def models():
    return {
        "Régression logistique": make_pipeline(StandardScaler(),
                                               LogisticRegression(max_iter=1000, class_weight="balanced")),
        "Gradient boosting": HistGradientBoostingClassifier(max_iter=300, learning_rate=0.05, random_state=42),
    }


def rank_fn(df: pd.DataFrame, col: str):
    ranked = df.sort_values(col, ascending=False).groupby("user_id")["product_id"].agg(list).to_dict()
    return lambda user_id, exclude: ranked.get(user_id, [])


def threshold_table(model, train_ex: pd.DataFrame, val_ex: pd.DataFrame) -> pd.DataFrame:
    model.fit(train_ex[FEATURES], train_ex["label"])
    val = val_ex.assign(p=model.predict_proba(val_ex[FEATURES])[:, 1])
    rows = []
    for t in THRESHOLDS:
        top = val[val["p"] >= t].sort_values("p", ascending=False).groupby("user_id").head(5)
        rows.append({
            "seuil": t,
            "précision des suggestions affichées": top["label"].mean(),
            "villageois avec au moins 1 suggestion": top["user_id"].nunique() / val["user_id"].nunique(),
            "suggestions moyennes par villageois": len(top) / val["user_id"].nunique(),
        })
    return pd.DataFrame(rows)


def main() -> None:
    orders, catalog = load_orders(), load_catalog()
    train, test = temporal_split(orders)

    # Seuil choisi sur la validation
    print("## Seuil de confiance (validation, gradient boosting)")
    table = threshold_table(models()["Gradient boosting"], examples_for(orders, 2), examples_for(orders, 1))
    print(table.round(3).to_markdown(index=False))

    # Test : entraînement sur l'avant-dernière commande, mesure sur la dernière
    train_ex, test_ex = examples_for(orders, 1), examples_for(orders, 0)
    test_ex["Baseline (habituels)"] = test_ex["up_ratio"]
    for name, model in models().items():
        model.fit(train_ex[FEATURES], train_ex["label"])
        test_ex[name] = model.predict_proba(test_ex[FEATURES])[:, 1]

    names = ["Baseline (habituels)", "Régression logistique", "Gradient boosting"]
    results = {n: evaluate(rank_fn(test_ex, n), train, test, len(catalog), mode="repeat") for n in names}
    print(f"\n## Mode repeat, K = 5 — {next(iter(results.values()))['villageois évalués']} villageois évalués")
    print(markdown_table(results))


if __name__ == "__main__":
    main()
