"""Tests du service de recommandation : chaque route respecte CONTRACT.md (§4 à §6)."""
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from src import recommend as reco
from src.api import app as api
from src.api.app import clean_items, create_app

READY = ["popular", "usual", "buy_again", "picked_for_you", "cold_start"]


@pytest.fixture(scope="module")
def client():
    app = create_app(start_warmup=False)
    app.state.warmup.run()  # préparation synchrone : les tests démarrent avec des modèles prêts
    return TestClient(app, raise_server_exceptions=False)


@pytest.fixture(autouse=True)
def fresh_state(client):
    yield
    reco.PREFERENCE_OVERRIDES.clear()
    reco.ERASED.clear()
    reco.LIVE_ORDERS.clear()
    reco.STOCK_OVERRIDES.clear()
    client.app.state.events.clear()


def error_code(response):
    return response.json()["error"]["code"]


def order_event(user_id="V-1001", order_id="O-WEB-1", product_id="FS-0001", **extra):
    return {"type": "order_placed", "session_id": "s-1", "occurred_at": "2026-12-04T10:00:00Z",
            "user_id": user_id, "order_id": order_id, "lines": [{"product_id": product_id, "quantity": 2}], **extra}


# ------------------------------------------------------------------ santé et démarrage

def test_health_is_ok_once_models_are_ready(client):
    response = client.get("/health")
    assert response.status_code == 200 and response.json() == {"status": "ok"}
    assert response.headers["X-Contract-Version"] == "0.1.0"


def test_every_route_says_warming_up_before_models_are_ready():
    cold = TestClient(create_app(start_warmup=False))
    assert cold.get("/health").status_code == 503
    assert cold.get("/health").json() == {"status": "warming_up"}
    for response in (cold.get("/recommendations/popular"), cold.post("/events", json={"events": []}),
                     cold.put("/stock/FS-0001", json={"stock": 0})):
        assert response.status_code == 503 and error_code(response) == "warming_up"


# ------------------------------------------------------------------ recommandations

@pytest.mark.parametrize("feature", READY)
def test_response_follows_the_contract(client, feature):
    response = client.get(f"/recommendations/{feature}", params={"user_id": "V-0001", "k": 3})
    assert response.status_code == 200
    body = response.json()
    assert body["feature"] == feature and body["user_id"] == "V-0001"
    assert 0 < len(body["items"]) <= 3
    for item in body["items"]:
        assert set(item) == {"product_id", "name", "score", "reason"}
        assert 0 <= item["score"] <= 1 and round(item["score"], 3) == item["score"]
        assert 0 < len(item["reason"]) <= 120


def test_popular_works_without_a_villager(client):
    body = client.get("/recommendations/popular", params={"category": "Bakery", "k": 2}).json()
    assert body["user_id"] is None and len(body["items"]) == 2


@pytest.mark.parametrize("feature", ["usual", "buy_again", "picked_for_you"])
def test_unknown_villager_gets_no_history(client, feature):
    response = client.get(f"/recommendations/{feature}", params={"user_id": "V-9999"})
    assert response.status_code == 404 and error_code(response) == "no_history"


@pytest.mark.parametrize("params", [{}, {"user_id": ""}])
def test_user_id_is_required_where_the_contract_says_so(client, params):
    response = client.get("/recommendations/usual", params=params)
    assert response.status_code == 400 and "user_id" in response.json()["error"]["message"]


@pytest.mark.parametrize("k", ["0", "21", "abc", "2.5", "-1"])
def test_k_must_be_between_1_and_20(client, k):
    response = client.get("/recommendations/popular", params={"k": k})
    assert response.status_code == 400 and error_code(response) == "invalid_parameter"


def test_unknown_feature_and_unknown_route(client):
    assert error_code(client.get("/recommendations/magic")) == "invalid_parameter"
    response = client.get("/nowhere")
    assert response.status_code == 404 and error_code(response) == "unknown_route"
    assert error_code(client.post("/health")) == "unknown_route"


def test_unknown_aisle_is_an_invalid_parameter(client):
    response = client.get("/recommendations/popular", params={"category": "Moon rocks"})
    assert response.status_code == 400 and error_code(response) == "invalid_parameter"


def test_a_feature_not_yet_in_main_is_an_explicit_error(client, monkeypatch):
    monkeypatch.setattr(api, "feature_function", lambda feature: None)
    response = client.get("/recommendations/cold_start", params={"user_id": "V-0001"})
    assert response.status_code == 500 and "pas encore disponible" in response.json()["error"]["message"]


def test_similar_passes_product_and_mode(client, monkeypatch):
    calls = []

    def fake_similar(product_id, k, user_id, mode):
        calls.append((product_id, k, user_id, mode))
        return [{"product_id": "FS-0002", "name": "x", "score": 0.5, "reason": "Même rayon."}]

    monkeypatch.setattr(api, "feature_function", lambda feature: fake_similar)
    assert client.get("/recommendations/similar", params={"product_id": "FS-0001", "mode": "replace", "k": 2}).status_code == 200
    assert calls == [("FS-0001", 2, None, "replace")]
    assert error_code(client.get("/recommendations/similar")) == "invalid_parameter"  # product_id manquant
    assert error_code(client.get("/recommendations/similar", params={"product_id": "FS-0001", "mode": "x"})) \
        == "invalid_parameter"


def test_an_unexpected_crash_still_answers_in_the_contract_format(client, monkeypatch):
    def crash(*args, **kwargs):
        raise KeyError("bug")

    monkeypatch.setattr(api, "feature_function", lambda feature: crash)
    response = client.get("/recommendations/usual", params={"user_id": "V-0001"})
    assert response.status_code == 500 and error_code(response) == "internal_error"


def test_clean_items_enforces_the_contract_whatever_the_feature():
    items = [{"product_id": "A", "name": "a", "score": 1.7, "reason": "x" * 200},
             {"product_id": "A", "name": "a", "score": 0.5, "reason": "doublon"},
             {"product_id": "B", "name": "b", "score": -0.2, "reason": "ok"},
             {"product_id": "C", "name": "c", "score": 0.12345, "reason": "ok"}]
    cleaned = clean_items(items, k=2)
    assert [i["product_id"] for i in cleaned] == ["A", "B"]
    assert cleaned[0]["score"] == 1 and cleaned[1]["score"] == 0
    assert len(cleaned[0]["reason"]) == 120 and cleaned[0]["reason"].endswith("…")


# ------------------------------------------------------------------ recherche réordonnée

IDS = ["FS-0001", "FS-0170", "FS-0159"]


def test_rerank_without_villager_keeps_the_order(client):
    assert client.post("/search/rerank", json={"product_ids": IDS}).json() == {"product_ids": IDS}
    assert client.post("/search/rerank", json={"user_id": None, "product_ids": IDS}).json()["product_ids"] == IDS


def test_rerank_uses_the_rerank_function_when_available(client, monkeypatch):
    monkeypatch.setattr(reco, "rerank", lambda user_id, ids: list(reversed(ids)), raising=False)
    assert client.post("/search/rerank", json={"user_id": "V-0001", "product_ids": IDS}).json()["product_ids"] \
        == list(reversed(IDS))


def test_rerank_never_returns_a_modified_list(client, monkeypatch):
    monkeypatch.setattr(reco, "rerank", lambda user_id, ids: ids[:-1] + ["FS-0999"], raising=False)
    assert client.post("/search/rerank", json={"user_id": "V-0001", "product_ids": IDS}).json()["product_ids"] == IDS


def test_rerank_without_history_keeps_the_order(client, monkeypatch):
    def no_history(user_id, ids):
        raise reco.RecommendationError("no_history", "aucun")

    monkeypatch.setattr(reco, "rerank", no_history, raising=False)
    assert client.post("/search/rerank", json={"user_id": "V-1001", "product_ids": IDS}).json()["product_ids"] == IDS


def test_rerank_puts_first_what_the_villager_bought(client):
    assert client.post("/events", json={"events": [order_event(product_id="FS-0159")]}).status_code == 202
    ranked = client.post("/search/rerank", json={"user_id": "V-1001", "product_ids": IDS}).json()["product_ids"]
    assert ranked[0] == "FS-0159" and sorted(ranked) == sorted(IDS)


@pytest.mark.parametrize("body", [{}, {"product_ids": "FS-0001"}, {"product_ids": [1, 2]},
                                  {"user_id": 42, "product_ids": IDS}])
def test_rerank_rejects_invalid_bodies(client, body):
    assert error_code(client.post("/search/rerank", json=body)) == "invalid_parameter"


# ------------------------------------------------------------------ événements

def test_events_accepts_valid_ones_and_explains_rejections(client):
    batch = [order_event(),
             {"type": "product_viewed", "session_id": "s", "occurred_at": "2026-12-04T10:00:00Z", "product_id": "FS-1"},
             {"type": "oops"},
             {"type": "cart_item_added", "session_id": "s", "occurred_at": "2026-12-04T10:00:00Z",
              "product_id": "FS-1", "quantity": True, "source": "catalog"},
             {"type": "product_viewed", "session_id": "s", "occurred_at": "hier", "product_id": "FS-1"}]
    response = client.post("/events", json={"events": batch})
    assert response.status_code == 202
    body = response.json()
    assert body["accepted"] == 2 and [r["index"] for r in body["rejected"]] == [2, 3, 4]
    assert all(r["reason"] for r in body["rejected"])
    assert len(client.app.state.events) == 2


@pytest.mark.parametrize("body", [{"events": "x"}, {"events": [{}] * 101}, {}])
def test_events_rejects_invalid_batches(client, body):
    assert error_code(client.post("/events", json=body)) == "invalid_parameter"


def test_events_rejects_invalid_json(client):
    response = client.post("/events", content=b"{oops", headers={"Content-Type": "text/plain"})
    assert response.status_code == 400 and error_code(response) == "invalid_parameter"


def test_an_order_from_the_site_joins_the_history_once(client):
    assert client.get("/recommendations/usual", params={"user_id": "V-1001"}).status_code == 404
    client.post("/events", json={"events": [order_event()]})
    client.post("/events", json={"events": [order_event()]})  # le site renvoie le même lot
    items = client.get("/recommendations/usual", params={"user_id": "V-1001"}).json()["items"]
    assert [i["product_id"] for i in items] == ["FS-0001"]
    assert items[0]["reason"] == "Dans votre dernière commande."
    # picked_for_you est entraîné au démarrage : le site bascule sur cold_start
    assert error_code(client.get("/recommendations/picked_for_you", params={"user_id": "V-1001"})) == "no_history"


def test_a_simulated_order_never_joins_the_history(client):
    response = client.post("/events", json={"events": [order_event(simulated=True)]})
    assert response.json()["accepted"] == 1  # reçu et gardé, marqué simulé (D-30)
    assert client.get("/recommendations/usual", params={"user_id": "V-1001"}).status_code == 404


def test_cold_start_answers_a_brand_new_villager(client):
    body = client.get("/recommendations/cold_start", params={"user_id": "V-1001", "k": 3}).json()
    assert len(body["items"]) == 3


def test_a_new_order_continues_the_numbering_of_the_history():
    before = reco._history("V-0001")["order_number"].max()
    reco.add_order("V-0001", "O-WEB-2", "2026-12-04T10:00:00+01:00", [{"product_id": "FS-0001", "quantity": 1}])
    history = reco._history("V-0001")
    new = history[history["order_id"] == "O-WEB-2"].iloc[0]
    assert new["order_number"] == before + 1 and new["order_date"] == pd.Timestamp("2026-12-04")


# ------------------------------------------------------------------ préférences, stock, effacement

def allergens_of(product_id):
    _, catalog, _ = reco._data()
    return catalog.set_index("id").loc[product_id, "allergens"]


def test_declared_allergens_from_the_site_are_respected(client):
    assert client.put("/villagers/V-0001/preferences", json={"declared_allergens": ["milk"]}).status_code == 204
    items = client.get("/recommendations/popular", params={"user_id": "V-0001", "k": 10}).json()["items"]
    assert items
    for item in items:
        allergens = allergens_of(item["product_id"])
        assert isinstance(allergens, str) and "milk" not in allergens.split("|")  # inconnu = jamais sûr


@pytest.mark.parametrize("body", [{"declared_diets": ["carnivore"]}, {"declared_allergens": "milk"},
                                  {"favorite_categories": [1]}])
def test_invalid_preferences_are_refused(client, body):
    assert error_code(client.put("/villagers/V-0001/preferences", json=body)) == "invalid_parameter"


def test_a_new_villager_is_created_by_its_preferences(client):
    assert client.put("/villagers/V-1002/preferences",
                      json={"declared_diets": ["vegan"], "favorite_categories": ["Bakery"]}).status_code == 204
    assert reco.preferences("V-1002") == {"declared_diets": ["vegan"], "declared_allergens": [],
                                          "favorite_categories": ["Bakery"]}


def test_out_of_stock_products_are_no_longer_recommended(client):
    first = client.get("/recommendations/usual", params={"user_id": "V-0001", "k": 1}).json()["items"][0]["product_id"]
    assert client.put(f"/stock/{first}", json={"stock": 0}).status_code == 204
    items = client.get("/recommendations/usual", params={"user_id": "V-0001", "k": 5}).json()["items"]
    assert first not in [i["product_id"] for i in items]


@pytest.mark.parametrize("product_id, body, code", [("FS-9999", {"stock": 1}, "unknown_product"),
                                                     ("FS-0001", {"stock": -1}, "invalid_parameter"),
                                                     ("FS-0001", {"stock": True}, "invalid_parameter"),
                                                     ("FS-0001", {}, "invalid_parameter")])
def test_invalid_stock_updates_are_refused(client, product_id, body, code):
    assert error_code(client.put(f"/stock/{product_id}", json=body)) == code


def test_erasure_forgets_the_villager(client):
    client.put("/villagers/V-0001/preferences", json={"declared_allergens": ["milk"]})
    client.post("/events", json={"events": [order_event(user_id="V-0001")]})
    assert client.delete("/villagers/V-0001").status_code == 204
    for feature in ("usual", "buy_again", "picked_for_you"):
        assert error_code(client.get(f"/recommendations/{feature}", params={"user_id": "V-0001"})) == "no_history"
    assert reco.preferences("V-0001")["declared_allergens"] == []
    assert not any(e.get("user_id") == "V-0001" for e in client.app.state.events)
    # Une commande passée après l'effacement repart d'un historique vide
    client.post("/events", json={"events": [order_event(user_id="V-0001", order_id="O-WEB-3")]})
    assert len(client.get("/recommendations/usual", params={"user_id": "V-0001"}).json()["items"]) == 1


def test_erasing_an_unknown_villager_is_not_an_error(client):
    assert client.delete("/villagers/V-4242").status_code == 204
