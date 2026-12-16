"""Tests de la feature 3 (produits similaires / Remplacer par)."""
import numpy as np
import pandas as pd
import pytest

import src.recommend as recommend
import src.similar as similar_mod
from src.recommend import RecommendationError, set_stock
from src.similar import MAX_REASON, family_key, numeric_similarity, similar

SAMPLE = [f"FS-{i:04d}" for i in range(1, 897, 9)]  # une centaine de produits répartis sur tout le catalogue


@pytest.fixture(autouse=True)
def _restore_stock():
    before = dict(recommend.STOCK_OVERRIDES)
    yield
    recommend.STOCK_OVERRIDES.clear()
    recommend.STOCK_OVERRIDES.update(before)


def catalog():
    return similar_mod._model()["catalog"].set_index("id")


def test_unknown_product_is_an_explicit_error():
    with pytest.raises(RecommendationError) as err:
        similar("FS-9999")
    assert err.value.code == "unknown_product"


@pytest.mark.parametrize("kwargs", [{"mode": "autre"}, {"k": 0}, {"k": 21}])
def test_invalid_parameters_are_explicit_errors(kwargs):
    with pytest.raises(RecommendationError) as err:
        similar("FS-0001", **kwargs)
    assert err.value.code == "invalid_parameter"


@pytest.mark.parametrize("mode", ["similar", "replace"])
def test_never_itself_nor_same_product_in_another_size(mode):
    family = dict(zip(catalog().index, family_key(catalog().reset_index()).to_numpy()))
    for pid in SAMPLE:
        for rec in similar(pid, 5, None, mode):
            assert rec["product_id"] != pid
            assert family[rec["product_id"]] != family[pid]


def test_size_variants_share_a_family_but_other_brands_do_not():
    fam = dict(zip(catalog().index, family_key(catalog().reset_index()).to_numpy()))
    assert fam["FS-0295"] == fam["FS-0296"]  # Arborio rice 1 kg et 2 kg, même marque
    other_brand = catalog()[(catalog()["name"].str.contains("Arborio")) & (catalog()["brand"] != catalog().loc["FS-0295", "brand"])]
    assert all(fam[i] != fam["FS-0295"] for i in other_brand.index)


def test_answers_are_short_ranked_and_explained_in_french():
    for pid in SAMPLE:
        recs = similar(pid, 5)
        assert len(recs) <= 5
        scores = [r["score"] for r in recs]
        assert scores == sorted(scores, reverse=True) and all(0 <= s <= 1 for s in scores)
        for r in recs:
            assert r["reason"] and len(r["reason"]) <= MAX_REASON and r["reason"].endswith(".")
            assert r["reason"].split()[0] in {"Même", "Pour", "Rayon"}


def test_replace_stays_in_the_same_subcategory_and_similar_in_the_same_category():
    cat = catalog()
    for pid in SAMPLE:
        for r in similar(pid, 5, None, "replace"):
            assert cat.loc[r["product_id"], "subcategory"] == cat.loc[pid, "subcategory"]
        for r in similar(pid, 5, None, "similar"):
            assert cat.loc[r["product_id"], "category"] == cat.loc[pid, "category"]


def test_replace_does_not_suggest_a_far_pack_size_of_the_same_product():
    # Still water 1.5 L : le pack de 9 L d'une autre marque n'est pas un remplaçant
    target = catalog()[catalog()["name"] == "Fizzwick Still water 1.5 L"].index[0]
    names = [r["name"] for r in similar(target, 20, None, "replace")]
    assert not any("Still water 9 L" in n for n in names)


def test_declared_allergen_is_never_suggested_and_unknown_allergens_neither(monkeypatch):
    monkeypatch.setattr(similar_mod, "_profile", lambda user_id: ({"milk", "gluten"}, set()))
    cat = catalog()
    seen = 0
    for pid in SAMPLE:
        for mode in ("similar", "replace"):
            for r in similar(pid, 5, "V-TEST", mode):
                allergens = cat.loc[r["product_id"], "allergens"]
                assert isinstance(allergens, str), "allergènes non renseignés : jamais proposé à un villageois allergique"
                assert not set(allergens.split("|")) & {"milk", "gluten"}
                seen += 1
    assert seen > 0


def test_without_a_user_unknown_allergens_are_allowed():
    cat = catalog()
    assert any(pd.isna(cat.loc[r["product_id"], "allergens"]) for pid in SAMPLE for r in similar(pid, 5))


def test_declared_diet_is_respected_for_food(monkeypatch):
    monkeypatch.setattr(similar_mod, "_profile", lambda user_id: (set(), {"vegan"}))
    cat = catalog()
    for pid in SAMPLE:
        for r in similar(pid, 5, "V-TEST"):
            if cat.loc[r["product_id"], "category"] in recommend.EDIBLE_CATEGORIES:
                assert "vegan" in cat.loc[r["product_id"], "labels"].split("|")


def test_out_of_stock_products_are_never_suggested():
    first = similar("FS-0001", 5)[0]["product_id"]
    set_stock(first, 0)
    assert first not in [r["product_id"] for r in similar("FS-0001", 5)]


def test_unit_prices_are_only_compared_on_the_same_basis():
    base = {"energy_kcal": np.nan, "fat_g": np.nan, "saturated_fat_g": np.nan, "sugars_g": np.nan,
            "salt_g": np.nan, "protein_g": np.nan, "fiber_g": np.nan, "nutriscore": None}
    per_kg = pd.DataFrame([{**base, "unit_price_basis": b, "unit_price_bells": p}
                           for b, p in [("per kg", 1000), ("per kg", 1000), ("per piece", 1000)]])
    sim = numeric_similarity(per_kg)
    assert sim[0, 1] == pytest.approx(1.0)  # même base, même prix
    assert sim[0, 2] == 0.0                 # kilo contre pièce : aucune comparaison possible


def test_reason_mentions_what_changes():
    reasons = " ".join(r["reason"] for pid in SAMPLE for r in similar(pid, 5))
    assert "moins cher" in reasons and "Nutri-Score" in reasons and "Même rayon" in reasons


def _ids(results):
    return {list(r.values())[0] for r in results}


def test_meme_produit_autre_marque_ou_autre_taille_exclu():
    from src.similar import similar
    # Lait demi-écrémé 1 L (Flowshopper Basics) : le même lait Driftwood Farms (1 L ou 2 L) n'est pas une découverte
    assert not _ids(similar("FS-0088", k=20)) & {"FS-0062", "FS-0063"}
    # Pour le remplacer, une autre taille du même lait n'est pas utile (autre marque à la même taille : oui)
    assert "FS-0063" not in _ids(similar("FS-0088", k=20, mode="replace"))


def test_un_seul_produit_par_nom_en_mode_similar():
    from src.similar import _base_name, _model, similar
    catalog = _model()["catalog"].set_index("id")
    ids = [list(r.values())[0] for r in similar("FS-0088", k=10)]
    bases = [_base_name(catalog.loc[i]) for i in ids]
    assert len(bases) == len(set(bases))
