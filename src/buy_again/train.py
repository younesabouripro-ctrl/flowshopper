"""Feature 2 — Buy it again : comparaison baseline / régression logistique / gradient boosting."""
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from src.data_loader import load_orders
from src.buy_again.build_dataset import FEATURES, make_train_test

K = 5


def ranking_metrics(df: pd.DataFrame, score_col: str, k: int = K) -> dict:
    """P@k, R@k, NDCG@k moyennés par villageois, et PR-AUC (adaptée au déséquilibre)."""
    precisions, recalls, ndcgs = [], [], []
    discounts = 1 / np.log2(np.arange(2, k + 2))

    for _, group in df.groupby("user_id"):
        n_pos = group["label"].sum()
        if n_pos == 0:  # rappel indéfini
            continue
        top = group.nlargest(k, score_col)["label"].to_numpy()
        hits = top.sum()
        precisions.append(hits / k)
        recalls.append(hits / n_pos)
        dcg = (top * discounts[:len(top)]).sum()
        idcg = discounts[:min(n_pos, k)].sum()
        ndcgs.append(dcg / idcg)

    return {
        f"P@{k}": np.mean(precisions),
        f"R@{k}": np.mean(recalls),
        f"NDCG@{k}": np.mean(ndcgs),
        "PR-AUC": average_precision_score(df["label"], df[score_col]),
    }


def main() -> None:
    train, test = make_train_test(load_orders())
    X_train, y_train = train[FEATURES], train["label"]
    X_test = test[FEATURES]
    results = {}

    test["score_baseline"] = test["up_ratio"]
    results["Baseline (habituels)"] = ranking_metrics(test, "score_baseline")

    logreg = make_pipeline(StandardScaler(),
                           LogisticRegression(max_iter=1000, class_weight="balanced"))
    logreg.fit(X_train, y_train)
    test["score_logreg"] = logreg.predict_proba(X_test)[:, 1]
    results["Régression logistique"] = ranking_metrics(test, "score_logreg")

    gb = HistGradientBoostingClassifier(max_iter=300, learning_rate=0.05, random_state=42)
    gb.fit(X_train, y_train)
    test["score_gb"] = gb.predict_proba(X_test)[:, 1]
    results["Gradient boosting"] = ranking_metrics(test, "score_gb")

    print(pd.DataFrame(results).T.round(4).to_markdown())


if __name__ == "__main__":
    main()