"""Filtre allergènes et régimes : aucune feature ne recommande un produit interdit.

Le test réécrit la règle (contrat §5) sans appeler is_allowed, pour ne pas vérifier le filtre
avec lui-même : un produit n'est jamais proposé s'il est en rupture, s'il contient un allergène
déclaré, si ses allergènes sont inconnus pour un villageois allergique, ou s'il contredit un
régime déclaré (rayons alimentaires).
"""
import pandas as pd
import pytest

import src.recommend as recommend
from src.recommend import RecommendationError, buy_again, picked_for_you
from src.similar import similar

SAMPLE_SIZE = 60  # villageois testés par feature (les premiers par identifiant : le test reste déterministe)
DIET_LABELS = {"vegan": {"vegan"}, "vegetarian": {"vegetarian", "vegan"}, "gluten_free": {"gluten_free"}}
EDIBLE = {"Food", "Beverages", "Baby"}


def split(value):
    return set(value.split("|")) if isinstance(value, str) and value else set()


def forbidden(product, allergens, diets):
    """Raison pour laquelle le produit est interdit à ce villageois, ou None."""
    if recommend.STOCK_OVERRIDES.get(product["id"], product["stock"]) <= 0:
        return "en rupture"
    if allergens:
        if pd.isna(product["allergens"]):
            return "allergènes non renseignés"
        if split(product["allergens"]) & allergens:
            return f"contient {split(product['allergens']) & allergens}"
    if diets and product["category"] in EDIBLE:
        labels = split(product["labels"])
        for diet in diets:
            if not (DIET_LABELS.get(diet, {diet}) & labels):
                return f"incompatible avec le régime {diet}"
    return None


@pytest.fixture(scope="module")
def world():
    orders, catalog, users = recommend._data()
    declared = users[users["declared_allergens"].notna() | users["declared_diets"].notna()]
    return catalog.set_index("id", drop=False), sorted(declared.index)[:SAMPLE_SIZE], users


def check(feature_name, recs, catalog, user_id, users):
    allergens, diets = split(users.loc[user_id, "declared_allergens"]), split(users.loc[user_id, "declared_diets"])
    for rec in recs:
        reason = forbidden(catalog.loc[rec["product_id"]], allergens, diets)
        assert reason is None, f"{feature_name} recommande {rec['product_id']} à {user_id} : {reason}"


@pytest.mark.parametrize("feature", [buy_again, picked_for_you], ids=["buy_again", "picked_for_you"])
def test_history_based_features_respect_declared_allergens_and_diets(feature, world):
    catalog, user_ids, users = world
    assert user_ids, "le jeu de données doit contenir des villageois avec allergies ou régimes"
    total = 0
    for user_id in user_ids:
        try:
            recs = feature(user_id, 5)
        except RecommendationError:  # villageois sans historique : erreur explicite, pas une recommandation
            continue
        check(feature.__name__, recs, catalog, user_id, users)
        total += len(recs)
    if feature is picked_for_you:
        assert total > 0, "picked_for_you doit proposer quelque chose à ces villageois"


@pytest.mark.parametrize("mode", ["similar", "replace"])
def test_similar_respects_declared_allergens_and_diets(mode, world):
    catalog, user_ids, users = world
    anchors = list(catalog.index)[::40]
    total = 0
    for user_id in user_ids:
        for product_id in anchors:
            recs = similar(product_id, 5, user_id, mode)
            check(f"similar/{mode}", recs, catalog, user_id, users)
            total += len(recs)
    assert total > 0


def test_a_product_that_runs_out_of_stock_disappears_from_every_feature(world):
    catalog, user_ids, users = world
    user_id = user_ids[0]
    before = dict(recommend.STOCK_OVERRIDES)
    try:
        for feature in (buy_again, picked_for_you):
            try:
                recs = feature(user_id, 5)
            except RecommendationError:
                continue
            for rec in recs:
                recommend.set_stock(rec["product_id"], 0)
            gone = {r["product_id"] for r in recs}
            assert not gone & {r["product_id"] for r in feature(user_id, 5)}
    finally:
        recommend.STOCK_OVERRIDES.clear()
        recommend.STOCK_OVERRIDES.update(before)
