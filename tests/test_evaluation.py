"""Tests du protocole d'évaluation commun."""
import pandas as pd
import pytest

from src.evaluation import (evaluate, markdown_table, ndcg_at_k, precision_at_k, recall_at_k,
                            relevant_items, temporal_split)


def orders():
    rows = [("U1", 1, "A"), ("U1", 1, "B"), ("U1", 2, "A"), ("U1", 3, "A"), ("U1", 3, "C"), ("U1", 3, "D"),
            ("U2", 1, "A"), ("U2", 2, "B"), ("U3", 1, "Z")]  # U3 n'a qu'une commande : cold start
    return pd.DataFrame(rows, columns=["user_id", "order_number", "product_id"]).assign(quantity=1)


def test_split_puts_each_villagers_last_order_in_test_without_leak():
    train, test = temporal_split(orders())
    assert set(test["order_number"].groupby(test["user_id"]).first()) == {3, 2, 1}
    for user in ("U1", "U2"):
        assert train[train["user_id"] == user]["order_number"].max() < test[test["user_id"] == user]["order_number"].min()
    assert len(train) + len(test) == len(orders())


def test_new_and_repeat_modes_are_complementary():
    train, test = temporal_split(orders())
    assert relevant_items(train, test, "new") == {"U1": {"C", "D"}, "U2": {"B"}}
    assert relevant_items(train, test, "repeat") == {"U1": {"A"}}


def test_villager_without_history_is_left_to_the_cold_start_evaluation():
    train, test = temporal_split(orders())
    assert "U3" not in relevant_items(train, test, "new")
    assert "U3" in relevant_items(train, test, "new", require_history=False)


def test_metrics_on_known_cases():
    assert precision_at_k(["a", "x", "b", "y", "z"], {"a", "b"}) == pytest.approx(0.4)
    assert recall_at_k(["a", "x", "b", "y", "z"], {"a", "b", "c", "d"}) == pytest.approx(0.5)
    assert ndcg_at_k(["a", "b", "x"], {"a", "b"}) == pytest.approx(1.0)
    assert ndcg_at_k(["x", "y", "a"], {"a"}) < 1.0
    assert ndcg_at_k(["x"], set()) == 0.0


def test_a_perfect_ranker_scores_one_and_cannot_cheat_with_already_bought_items():
    train, test = temporal_split(orders())
    truth = relevant_items(train, test, "new")
    perfect = lambda user, exclude: ["A", "B"] + sorted(truth[user])  # commence par des produits déjà achetés
    res = evaluate(perfect, train, test, catalog_size=10, mode="new", k=2)
    assert res["NDCG@2"] == pytest.approx(1.0)  # le protocole a retiré A et B (déjà achetés)
    assert res["villageois évalués"] == 2


def test_a_ranker_repeating_a_product_gets_no_bonus():
    train, test = temporal_split(orders())
    repeated = lambda user, exclude: ["C", "C", "C", "C", "C"]
    once = lambda user, exclude: ["C"]
    assert evaluate(repeated, train, test, 10)["P@5"] == evaluate(once, train, test, 10)["P@5"]


def test_markdown_table_has_one_row_per_approach():
    table = markdown_table({"x": {"villageois évalués": 3, "P@5": 0.1, "Couverture": 0.5},
                            "y": {"villageois évalués": 3, "P@5": 0.2, "Couverture": 0.4}})
    assert table.count("\n") == 3 and "| x | 0.1000 | 0.5000 |" in table
