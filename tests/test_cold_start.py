"""Tests de la feature 5 : les signaux du cold start."""
import numpy as np
import pandas as pd
import pytest

from src.cold_start.evaluate import allowed_mask
from src.cold_start.scores import (cold_start_scores, favorite_mask, history_weights, popularity_vector,
                                   similarity_to_history)

IDS = np.array(["PAIN", "LAIT", "CAFE", "SAVON"])


def orders():
    rows = [("U1", 1, "PAIN"), ("U1", 1, "LAIT"), ("U1", 2, "PAIN"), ("U1", 3, "CAFE"),
            ("U2", 1, "PAIN"), ("U3", 1, "PAIN"), ("U3", 1, "LAIT")]
    return pd.DataFrame(rows, columns=["user_id", "order_number", "product_id"])


def catalog():
    return pd.DataFrame({"id": IDS, "subcategory": ["Bakery", "Dairy & Eggs", "Pantry", "Cleaning"],
                         "category": ["Food", "Food", "Food", "Household"],
                         "allergens": ["gluten", "milk", np.nan, "none"],
                         "labels": ["vegan", "vegetarian", "vegan", ""]})


def test_popularity_counts_villagers_and_is_between_0_and_1():
    pop = popularity_vector(orders(), IDS)
    assert pop.tolist() == pytest.approx([1, 2 / 3, 1 / 3, 0])


def test_favorites_match_an_aisle_or_a_whole_department():
    assert favorite_mask(catalog(), {"Bakery"}).tolist() == [True, False, False, False]
    assert favorite_mask(catalog(), {"Household"}).tolist() == [False, False, False, True]
    assert not favorite_mask(catalog(), set()).any()


def test_history_gives_recent_orders_more_weight():
    u1 = orders()[orders()["user_id"] == "U1"]
    h = history_weights(u1, IDS, half_life=1)
    assert h.max() == 1 and h[3] == 0
    assert h[IDS.tolist().index("CAFE")] > h[IDS.tolist().index("LAIT")]  # dernière commande vs première
    assert not history_weights(u1.iloc[0:0], IDS).any()  # sans commande : rien


def test_similarity_to_history_is_zero_without_history():
    sim = np.eye(4)
    assert not similarity_to_history(sim, np.zeros(4)).any()
    assert similarity_to_history(sim, np.array([1.0, 0, 0, 0])).tolist() == [1, 0, 0, 0]


def test_scores_combine_the_three_signals():
    pop, fav, hist = np.array([1.0, 0.5, 0.2, 0]), np.array([0, 1.0, 0, 0]), np.array([0, 0, 1.0, 0])
    assert IDS[np.argmax(cold_start_scores(pop, fav, fav_weight=1))] == "LAIT"  # rayon préféré : devant tout
    assert cold_start_scores(pop, fav, fav_weight=0).tolist() == pop.tolist()
    ranked = np.argsort(-cold_start_scores(pop, fav, hist, fav_weight=1, hist_weight=10))
    assert IDS[ranked[0]] == "CAFE"  # déjà acheté : devant le rayon préféré et le plus populaire


def test_evaluation_applies_the_same_safety_rules_as_production():
    assert allowed_mask(catalog(), {"milk"}, set()).tolist() == [True, False, False, True]  # inconnu = pas sûr
    assert allowed_mask(catalog(), set(), {"vegan"}).tolist() == [True, False, True, True]  # hors alimentaire : libre
