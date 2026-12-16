"""Recherche réordonnée : mêmes identifiants, d'abord ce que le villageois achète, sécurité respectée."""
import pandas as pd
import pytest

from src import recommend as reco
from src.data_loader import load_catalog, load_orders
from src.recommend import popular, rerank, set_preferences, set_stock
from src.rerank.evaluate import product_word, search_results

CATALOG = load_catalog().set_index("id")
ORDERS = load_orders()
BAKERY = CATALOG.index[CATALOG["subcategory"] == "Bakery"].sort_values().tolist()


@pytest.fixture(autouse=True)
def site_state():
    yield
    reco.PREFERENCE_OVERRIDES.clear()
    reco.LIVE_ORDERS.clear()
    reco.ERASED.clear()
    reco.STOCK_OVERRIDES.clear()


def test_returns_exactly_the_same_ids():
    ids = CATALOG.index[:500].tolist()[::-1] + ["FS-0001"]  # 500 résultats, dont un doublon
    ranked = rerank("V-0001", ids)
    assert sorted(ranked) == sorted(ids)


def test_puts_first_what_the_villager_buys_most():
    history = ORDERS[(ORDERS["user_id"] == "V-0001") & ORDERS["product_id"].isin(BAKERY)]
    assert not history.empty
    ranked = rerank("V-0001", BAKERY)
    assert set(ranked[:3]) <= set(history["product_id"])
    assert ranked[0] in set(history[history["order_number"] == history["order_number"].max()]["product_id"])


def test_without_history_follows_popularity():
    ranked = rerank("V-1001", BAKERY)  # nouveau villageois
    expected = [r["product_id"] for r in popular(k=len(CATALOG), category="Bakery")]
    assert ranked[:len(expected)] == expected


def test_a_new_order_moves_the_product_up_at_once():
    last = [p for p in rerank("V-1001", BAKERY) if CATALOG.loc[p, "stock"] > 0][-1]
    reco.add_order("V-1001", "O-WEB-1", "2026-12-05", [{"product_id": last, "quantity": 1}])
    assert rerank("V-1001", BAKERY)[0] == last


def test_after_erasure_the_history_is_no_longer_used():
    reco.erase_villager("V-0001")
    assert rerank("V-0001", BAKERY) == rerank("V-1001", BAKERY)


def test_allergens_diets_and_ruptures_go_last():
    set_preferences("V-1001", {"declared_allergens": ["milk"]})
    ranked = rerank("V-1001", BAKERY)
    safe = [p for p in BAKERY if pd.notna(CATALOG.loc[p, "allergens"])
            and "milk" not in CATALOG.loc[p, "allergens"].split("|")]
    assert safe and set(ranked[:len(safe)]) == set(safe)

    top = ranked[0]
    set_stock(top, 0)
    after = rerank("V-1001", BAKERY)
    assert set(after[:len(safe) - 1]) == set(safe) - {top}  # en rupture : derrière tous les produits sûrs


def test_unknown_ids_stay_last_in_received_order():
    ranked = rerank("V-0001", ["FS-9999", "FS-0001", "XX", "FS-0002"])
    assert ranked[2:] == ["FS-9999", "XX"]


def test_ties_keep_the_site_order():
    reco.erase_villager("V-0001")
    unknown = ["ZZ-3", "ZZ-1", "ZZ-2"]
    assert rerank("V-0001", unknown) == unknown


def test_product_word_and_site_search():
    assert product_word("Coral Bay Gourmet Brioche loaf 400 g", "Coral Bay Gourmet") == "loaf"
    catalog = load_catalog().sort_values("id").reset_index(drop=True)
    haystack = (catalog["name"] + " " + catalog["brand"] + " " + catalog["subcategory"]).str.lower().to_numpy()
    site_rank = pd.Series(range(len(catalog))).to_numpy()
    found = search_results(haystack, site_rank, "BAKERY")
    assert set(catalog["id"].iloc[found]) >= set(BAKERY)
