"""Chargement des CSV Flowshopper et split train/test commun."""
from pathlib import Path
import pandas as pd

DATA_DIR = Path(__file__).resolve().parent.parent / "data"


def load_catalog() -> pd.DataFrame:
    return pd.read_csv(DATA_DIR / "flowshopper_catalog.csv")


def load_users() -> pd.DataFrame:
    return pd.read_csv(DATA_DIR / "flowshopper_users.csv")


def load_orders() -> pd.DataFrame:
    orders = pd.read_csv(DATA_DIR / "flowshopper_orders.csv", parse_dates=["order_date"])
    return orders.sort_values(["user_id", "order_number"]).reset_index(drop=True)


def split_last_order(orders: pd.DataFrame):
    """Split provisoire : la dernière commande de chaque villageois va en test,
    tout le reste en train. À remplacer par le protocole officiel."""
    last = orders.groupby("user_id")["order_number"].transform("max")
    train = orders[orders["order_number"] < last]
    test = orders[orders["order_number"] == last]
    return train, test


if __name__ == "__main__":
    orders = load_orders()
    train, test = split_last_order(orders)
    print("Lignes de commande :", len(orders))
    print("Villageois         :", orders["user_id"].nunique())
    print("Commandes          :", orders["order_id"].nunique())
    print("Produits achetés   :", orders["product_id"].nunique())
    print("Période            :", orders["order_date"].min().date(), "→", orders["order_date"].max().date())
    print("Commandes / villageois (moyenne) :",
          round(orders.groupby("user_id")["order_id"].nunique().mean(), 1))
    print("Train / test       :", len(train), "/", len(test))