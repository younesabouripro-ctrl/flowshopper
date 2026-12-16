import pandas as pd
import pytest

from src import recommend as reco_module
from src.recommend import (STOCK_OVERRIDES, RecommendationError, buy_again, cold_start, picked_for_you, popular,
                           set_preferences, set_stock, usual)
from src.data_loader import load_catalog, load_orders, load_users

USERS = load_users()
CATALOG = load_catalog().set_index("id")
ORDERS = load_orders()
ALLERGIC = USERS[USERS["declared_allergens"].notna()]["user_id"].head(10).tolist()
VEGAN = USERS[USERS["declared_diets"].fillna("").str.contains("vegan")]["user_id"].head(5).tolist()
FEATURES = [buy_again, picked_for_you, popular, usual, cold_start]
NEED_HISTORY = [buy_again, picked_for_you, usual]  # popular marche sans historique


@pytest.mark.parametrize("recommend", FEATURES)
@pytest.mark.parametrize("user_id", ALLERGIC)
def test_never_recommends_declared_or_unknown_allergen(recommend, user_id):
    declared = set(USERS.set_index("user_id").loc[user_id, "declared_allergens"].split("|"))
    for reco in recommend(user_id, k=10):
        allergens = CATALOG.loc[reco["product_id"], "allergens"]
        assert pd.notna(allergens), "un allergène inconnu n'est jamais sûr"
        assert not set(allergens.split("|")) & declared


@pytest.mark.parametrize("recommend", FEATURES)
@pytest.mark.parametrize("user_id", VEGAN)
def test_vegan_gets_only_vegan_food(recommend, user_id):
    for reco in recommend(user_id, k=10):
        product = CATALOG.loc[reco["product_id"]]
        if product["category"] in {"Food", "Beverages", "Baby"}:
            assert "vegan" in str(product["labels"]).split("|")


@pytest.mark.parametrize("recommend", FEATURES)
def test_every_recommendation_has_a_reason_and_list_is_short(recommend):
    recos = recommend("V-0001", k=5)
    assert 0 < len(recos) <= 5
    assert all(r["reason"] for r in recos)


def test_buy_again_only_suggests_already_bought_products():
    bought = set(ORDERS[ORDERS["user_id"] == "V-0001"]["product_id"])
    assert {r["product_id"] for r in buy_again("V-0001")} <= bought


def test_picked_for_you_never_suggests_already_bought_products():
    bought = set(ORDERS[ORDERS["user_id"] == "V-0001"]["product_id"])
    assert not {r["product_id"] for r in picked_for_you("V-0001")} & bought


@pytest.mark.parametrize("recommend", NEED_HISTORY)
def test_unknown_villager_fails_explicitly(recommend):
    with pytest.raises(RecommendationError) as error:
        recommend("V-9999")
    assert error.value.code == "no_history"


def test_buy_again_never_crashes_when_nothing_passes_the_threshold():
    # V-0035 : 1 à 2 commandes, aucun produit au-dessus du seuil de confiance
    assert buy_again("V-0035") == [] or all(r["reason"] for r in buy_again("V-0035"))


@pytest.mark.parametrize("recommend", FEATURES)
def test_never_recommends_out_of_stock_products(recommend):
    out = set(CATALOG.index[CATALOG["stock"] == 0])
    for user_id in USERS["user_id"].head(40):
        try:
            recos = recommend(user_id, k=10)
        except RecommendationError:
            continue
        assert not {r["product_id"] for r in recos} & out


# --------------------------------------------------------------------------- feature 1

def test_popular_works_without_a_villager():
    recos = popular(k=5)
    assert len(recos) == 5 and all(r["reason"].startswith("Acheté par ") for r in recos)
    assert [r["score"] for r in recos] == sorted((r["score"] for r in recos), reverse=True)


def test_popular_counts_distinct_villagers():
    top = popular(k=1)[0]
    n_buyers = ORDERS[ORDERS["product_id"] == top["product_id"]]["user_id"].nunique()
    assert top["reason"] == f"Acheté par {n_buyers} villageois de l'île."
    assert top["score"] == round(n_buyers / ORDERS["user_id"].nunique(), 3)


def test_popular_filters_by_aisle_and_rejects_an_unknown_one():
    assert all(CATALOG.loc[r["product_id"], "subcategory"] == "Bakery" for r in popular(k=5, category="Bakery"))
    assert all(CATALOG.loc[r["product_id"], "category"] == "Pet" for r in popular(k=5, category="Pet"))
    with pytest.raises(RecommendationError) as error:
        popular(category="Garden")
    assert error.value.code == "invalid_parameter"


def test_popular_drops_a_product_that_runs_out_of_stock():
    top = popular(k=1)[0]["product_id"]
    try:
        set_stock(top, 0)
        assert top not in {r["product_id"] for r in popular(k=20)}
    finally:
        STOCK_OVERRIDES.pop(top, None)


def test_usual_only_suggests_already_bought_products_with_a_counted_reason():
    bought = set(ORDERS[ORDERS["user_id"] == "V-0001"]["product_id"])
    recos = usual("V-0001", k=5)
    assert recos and {r["product_id"] for r in recos} <= bought
    assert all(r["reason"].startswith("Dans ") and r["reason"].endswith("commande.") or
               r["reason"].endswith("commandes.") for r in recos)
    assert all(0 < r["score"] <= 1 for r in recos)


def test_usual_puts_first_a_product_bought_in_every_recent_order():
    history = ORDERS[ORDERS["user_id"] == "V-0001"]
    last10 = history[history["order_number"] > history["order_number"].max() - 10]
    counts = last10.groupby("product_id")["order_number"].nunique()
    always = set(counts[counts == last10["order_number"].nunique()].index)
    if always:
        top = usual("V-0001", k=1)[0]
        assert top["product_id"] in always
        assert top["reason"] == "Dans chacune de vos 10 dernières commandes."


def test_picked_for_you_skips_same_product_from_another_brand():
    from src.recommend import _generic_name
    bought = ORDERS[ORDERS["user_id"] == "V-0001"]["product_id"].unique()
    bought_names = {_generic_name(CATALOG.loc[p]) for p in bought}
    for reco in picked_for_you("V-0001", k=10):
        product = CATALOG.loc[reco["product_id"]]
        assert _generic_name(product) not in bought_names


# --------------------------------------------------------------------------- feature 5

@pytest.fixture
def site_state():
    """Remet à zéro ce que le site a envoyé (préférences, commandes, effacements)."""
    yield
    reco_module.PREFERENCE_OVERRIDES.clear()
    reco_module.LIVE_ORDERS.clear()
    reco_module.ERASED.clear()


def test_cold_start_never_says_no_history(site_state):
    recos = cold_start("V-1001", k=5)  # nouveau villageois : ni commande, ni préférence
    assert len(recos) == 5
    assert all(r["reason"].startswith("Un des préférés de l'île : acheté par ") for r in recos)
    assert [r["product_id"] for r in recos] == [r["product_id"] for r in popular(k=5)]


def test_cold_start_favours_the_declared_aisles(site_state):
    set_preferences("V-1001", {"favorite_categories": ["Bakery"]})
    recos = cold_start("V-1001", k=5)
    assert all(CATALOG.loc[r["product_id"], "subcategory"] == "Bakery" for r in recos)
    assert all(r["reason"].endswith("au rayon « Bakery » que vous aimez.") for r in recos)


def test_cold_start_stops_using_declared_aisles_once_there_is_history(site_state):
    set_preferences("V-1001", {"favorite_categories": ["Bakery"]})
    reco_module.add_order("V-1001", "O-WEB-1", "2026-12-04", [{"product_id": "FS-0084", "quantity": 1}])
    recos = cold_start("V-1001", k=5)
    assert recos[0]["product_id"] == "FS-0084"
    assert [r["product_id"] for r in recos[1:]] == [r["product_id"] for r in popular(k=6)
                                                     if r["product_id"] != "FS-0084"][:4]


def test_cold_start_puts_first_what_was_already_bought(site_state):
    reco_module.add_order("V-1001", "O-WEB-1", "2026-12-04", [{"product_id": "FS-0002", "quantity": 1}])
    top = cold_start("V-1001", k=5)[0]
    assert top["product_id"] == "FS-0002" and top["reason"] == "Dans votre dernière commande."


def test_cold_start_respects_allergens_sent_by_the_site(site_state):
    set_preferences("V-1001", {"declared_allergens": ["milk"], "favorite_categories": ["Dairy & Eggs"]})
    for r in cold_start("V-1001", k=10):
        allergens = CATALOG.loc[r["product_id"], "allergens"]
        assert pd.notna(allergens) and "milk" not in allergens.split("|")


def test_cold_start_after_erasure_starts_from_scratch(site_state):
    reco_module.erase_villager("V-0001")
    recos = cold_start("V-0001", k=5)
    assert [r["product_id"] for r in recos] == [r["product_id"] for r in popular(k=5)]


def test_cold_start_scores_stay_between_0_and_1(site_state):
    for user_id in ("V-0001", "V-1001"):
        scores = [r["score"] for r in cold_start(user_id, k=10)]
        assert all(0 < s <= 1 for s in scores) and scores == sorted(scores, reverse=True)
