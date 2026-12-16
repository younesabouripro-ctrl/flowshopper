"""Feature 2 — Buy it again : dataset de classification (villageois, produit déjà acheté).

Les features sont calculées uniquement sur les commandes antérieures à la cible
pour éviter toute fuite de données.
"""
import numpy as np
import pandas as pd

from src.data_loader import load_orders

FEATURES = [
    "up_n_orders", "up_ratio", "up_total_qty",
    "days_since_last", "orders_since_last",
    "up_mean_interval", "overdue_ratio",
    "u_n_orders", "u_avg_basket", "p_n_users",
]

UNDEFINED_INTERVAL = -1  # produit acheté une seule fois : intervalle non défini


def build_examples(history: pd.DataFrame, targets: pd.DataFrame) -> pd.DataFrame:
    target_info = targets.groupby("user_id").agg(target_date=("order_date", "first"))

    user = history.groupby("user_id").agg(
        u_n_orders=("order_id", "nunique"),
        u_last_number=("order_number", "max"),
    )
    user["u_avg_basket"] = history.groupby(["user_id", "order_id"]).size().groupby("user_id").mean()

    up = history.groupby(["user_id", "product_id"]).agg(
        up_n_orders=("order_id", "nunique"),
        up_total_qty=("quantity", "sum"),
        up_first_date=("order_date", "min"),
        up_last_date=("order_date", "max"),
        up_last_number=("order_number", "max"),
    ).reset_index()

    # Popularité en nombre de clients distincts, pas en volume vendu
    p_n_users = history.groupby("product_id")["user_id"].nunique().rename("p_n_users")

    df = (up.merge(user, on="user_id")
            .merge(target_info, on="user_id")
            .merge(p_n_users, on="product_id"))

    df["up_ratio"] = df["up_n_orders"] / df["u_n_orders"]
    df["days_since_last"] = (df["target_date"] - df["up_last_date"]).dt.days
    df["orders_since_last"] = df["u_last_number"] - df["up_last_number"]

    span = (df["up_last_date"] - df["up_first_date"]).dt.days
    df["up_mean_interval"] = np.where(df["up_n_orders"] > 1, span / (df["up_n_orders"] - 1), np.nan)
    # > 1 : le délai habituel de réachat est dépassé
    df["overdue_ratio"] = df["days_since_last"] / df["up_mean_interval"]
    df[["up_mean_interval", "overdue_ratio"]] = df[["up_mean_interval", "overdue_ratio"]].fillna(UNDEFINED_INTERVAL)

    positives = targets[["user_id", "product_id"]].drop_duplicates().assign(label=1)
    df = df.merge(positives, on=["user_id", "product_id"], how="left")
    df["label"] = df["label"].fillna(0).astype(int)

    return df[["user_id", "product_id"] + FEATURES + ["label"]]


def make_train_test(orders: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Split temporel par villageois : avant-dernière commande en train, dernière en test."""
    last = orders.groupby("user_id")["order_number"].transform("max")

    test = build_examples(orders[orders["order_number"] < last],
                          orders[orders["order_number"] == last])
    train = build_examples(orders[orders["order_number"] < last - 1],
                           orders[orders["order_number"] == last - 1])
    return train, test


if __name__ == "__main__":
    train, test = make_train_test(load_orders())
    for name, df in [("train", train), ("test", test)]:
        print(f"{name}: {len(df)} lignes, {df['user_id'].nunique()} villageois, "
              f"{df['label'].mean():.1%} de positifs")