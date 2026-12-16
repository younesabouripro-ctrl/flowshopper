"""Tests de la feature 1 : popularité et produits habituels."""
import pandas as pd
import pytest

from src.trending.scores import (order_ages, popularity, popularity_in_user_aisles, ranking,
                                 usual_scores)


def orders():
    # (villageois, n° de commande, date, produit, quantité)
    rows = [
        ("U1", 1, "2026-01-01", "PAIN", 1), ("U1", 1, "2026-01-01", "LAIT", 1),
        ("U1", 2, "2026-02-01", "PAIN", 1),
        ("U1", 3, "2026-03-01", "PAIN", 1), ("U1", 3, "2026-03-01", "CAFE", 1),
        ("U1", 4, "2026-04-01", "CAFE", 1), ("U1", 4, "2026-04-01", "CAFE", 1),  # doublon de ligne
        ("U2", 1, "2026-01-15", "LAIT", 50),  # un seul gros acheteur
        ("U3", 1, "2026-03-20", "PAIN", 1), ("U3", 2, "2026-03-28", "CAFE", 1),
    ]
    df = pd.DataFrame(rows, columns=["user_id", "order_number", "order_date", "product_id", "quantity"])
    df["order_date"] = pd.to_datetime(df["order_date"])
    df["order_id"] = df["user_id"] + "-" + df["order_number"].astype(str)
    return df


def catalog():
    return pd.DataFrame({"id": ["PAIN", "LAIT", "CAFE"], "subcategory": ["Bakery", "Dairy & Eggs", "Pantry"]})


# ------------------------------------------------------------------------- popularité

def test_volume_favours_one_big_buyer_but_buyers_counts_villagers():
    assert popularity(orders(), "volume").index[0] == "LAIT"  # 51 unités, mais 2 villageois
    buyers = popularity(orders(), "buyers")
    assert buyers["PAIN"] == 2 and buyers["LAIT"] == 2 and buyers["CAFE"] == 2


def test_orders_counts_each_order_once():
    assert popularity(orders(), "orders")["PAIN"] == 4


def test_recent_buyers_only_look_at_the_last_days():
    recent = popularity(orders(), "recent_buyers", window_days=28)  # après le 04/03/2026
    assert set(recent.index) == {"PAIN", "CAFE"}
    assert recent["CAFE"] == 2 and recent["PAIN"] == 1


def test_popularity_ties_are_stable():
    assert list(popularity(orders(), "buyers").index) == ["CAFE", "LAIT", "PAIN"]


def test_unknown_popularity_method_is_explicit():
    with pytest.raises(ValueError, match="méthode inconnue"):
        popularity(orders(), "magic")


def test_aisles_weight_popularity_by_the_villagers_own_aisles():
    table = popularity_in_user_aisles(orders(), catalog()).set_index(["user_id", "product_id"])["score"]
    assert table[("U2", "LAIT")] == pytest.approx(2)  # 100 % de ses achats dans ce rayon
    assert ("U2", "PAIN") not in table.index  # jamais acheté dans ce rayon


# ------------------------------------------------------------------------- habituels

def test_order_age_is_zero_for_the_last_order():
    ages = order_ages(orders())
    assert ages.loc[ages["user_id"] == "U1"].groupby("order_number")["age"].first().tolist() == [3, 2, 1, 0]


def test_frequency_counts_orders_not_lines():
    table = usual_scores(orders(), "frequency").set_index(["user_id", "product_id"])
    assert table.loc[("U1", "CAFE"), "n_orders"] == 2  # la ligne en double ne compte qu'une fois
    assert ranking(usual_scores(orders(), "frequency"))["U1"][0] == "PAIN"  # 3 commandes sur 4


def test_last_n_prefers_what_was_bought_lately():
    top = ranking(usual_scores(orders(), "last_n", n=2))["U1"]
    assert top[0] == "CAFE"  # dans les 2 dernières commandes
    assert "LAIT" not in top  # rien dans les 2 dernières : pas habituel


def test_decay_gives_recent_orders_more_weight():
    table = usual_scores(orders(), "decay", half_life=1).set_index(["user_id", "product_id"])["score"]
    assert table[("U1", "CAFE")] > table[("U1", "PAIN")] > table[("U1", "LAIT")]
    long = usual_scores(orders(), "decay", half_life=100).set_index(["user_id", "product_id"])["score"]
    assert long[("U1", "PAIN")] > long[("U1", "CAFE")]  # longue mémoire : la fréquence l'emporte


def test_reason_fields_count_the_recent_window():
    row = usual_scores(orders(), "frequency", n=10).set_index(["user_id", "product_id"]).loc[("U1", "PAIN")]
    assert (row["n_orders"], row["n_recent"], row["recent_window"], row["total_orders"]) == (3, 3, 4, 4)


def test_unknown_usual_method_is_explicit():
    with pytest.raises(ValueError, match="méthode inconnue"):
        usual_scores(orders(), "magic")
