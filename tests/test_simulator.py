"""Tests du simulateur de trafic."""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer, ThreadingHTTPServer

import pytest

from simulator.simulate import (BATCH_SIZE, EVENT_TYPES, PROFILES, generate, load_data, pin_for, post_as_villagers,
                                post_batches)


@pytest.fixture(scope="module")
def data():
    return load_data()


def test_same_seed_gives_the_same_visits(data):
    a, _ = generate(data, 10, seed=7)
    b, _ = generate(data, 10, seed=7)
    strip = lambda events: [{k: v for k, v in e.items() if k != "occurred_at"} for e in events]
    assert strip(a) == strip(b)


def test_every_event_is_marked_simulated_and_follows_the_contract_shape(data):
    events, _ = generate(data, 40, seed=1)
    assert events
    for e in events:
        assert e["simulated"] is True
        assert e["type"] in EVENT_TYPES
        assert e["user_id"] in data["users"] and e["session_id"] and e["occurred_at"].endswith("Z")
        if e["type"].startswith("recommendation_"):
            assert e["feature"]
        if e["type"] in ("recommendation_clicked", "recommendation_dismissed"):
            assert isinstance(e["position"], int) and e["position"] >= 1


def test_order_placed_is_off_by_default_and_opt_in(data):
    assert not any(e["type"] == "order_placed" for e in generate(data, 40, seed=2)[0])
    with_orders = [e for e in generate(data, 40, seed=2, include_orders=True)[0] if e["type"] == "order_placed"]
    assert with_orders and all(e["lines"] and "product_id" in e["lines"][0] for e in with_orders)


def test_profiles_behave_differently(data):
    resetti, _ = generate(data, 30, seed=3, profiles=["resetti"])
    assert not any(e["type"] in ("product_viewed", "search_performed") for e in resetti)  # une page, terminé
    gulliver, _ = generate(data, 30, seed=3, profiles=["gulliver"])
    basket = [e for e in gulliver if e["type"] == "cart_item_added" and e["source"] == "usual_basket"]
    assert basket
    for e in basket:  # il ne rachète que ce qu'il achète déjà
        assert e["product_id"] in data["history"][e["user_id"]]
    explorer, _ = generate(data, 30, seed=3, profiles=["explorer"])
    assert len(explorer) > 2 * len(resetti)


def test_invalid_events_are_produced_on_request_and_only_then(data):
    clean, _ = generate(data, 30, seed=4)
    assert all(e["type"] in EVENT_TYPES and "session_id" in e for e in clean)
    dirty, _ = generate(data, 30, seed=4, invalid_rate=0.3)
    assert any(e["type"] not in EVENT_TYPES or "session_id" not in e or e["occurred_at"] == "hier soir"
               or isinstance(e.get("product_id"), int) for e in dirty)


def test_unreachable_recommendation_service_falls_back_to_popular_products(data):
    events, _ = generate(data, 10, seed=5, reco_url="http://127.0.0.1:9")  # port fermé
    shown = [e for e in events if e["type"] == "recommendation_shown"]
    assert shown and all(set(e["product_ids"]) <= set(data["popular"]) for e in shown)


def test_events_are_posted_in_batches_of_at_most_100(data):
    received = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            received.append(len(body["events"]))
            self.send_response(202)
            self.end_headers()
            self.wfile.write(json.dumps({"accepted": len(body["events"]) - 1, "rejected": [{"reason": "x"}]}).encode())

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    events, _ = generate(data, 30, seed=6)
    summary = post_batches(events, f"http://127.0.0.1:{server.server_port}/api/events")
    server.shutdown()
    assert max(received) <= BATCH_SIZE and sum(received) == len(events)
    assert summary["sent"] == len(events) and summary["rejected"] == len(received) and summary["failed_batches"] == 0


def test_posting_to_a_dead_site_does_not_crash(data):
    events, _ = generate(data, 3, seed=8)
    assert post_batches(events, "http://127.0.0.1:9/api/events")["failed_batches"] >= 1


def test_all_profiles_are_known():
    assert set(PROFILES) == {"tortimer", "gulliver", "resetti", "explorer"}


class FakeSite:
    """Imite les règles du vrai site : connexion par cookie, consentement requis, identifiant lu dans la session."""

    def __init__(self, blocked=()):
        self.blocked, self.pins, self.consents, self.accepted, self.rejected = set(blocked), {}, {}, 0, 0
        site = self

        class Handler(BaseHTTPRequestHandler):
            def reply(self, code, body=None, cookie=None):
                self.send_response(code)
                if cookie:
                    self.send_header("Set-Cookie", f"fs_session={cookie}; Path=/; HttpOnly")
                self.end_headers()
                self.wfile.write(json.dumps(body or {}).encode())

            def user(self):
                token = (self.headers.get("Cookie") or "").replace("fs_session=", "")
                return token.removeprefix("tok-") if token.startswith("tok-") else None

            def read(self):
                return json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")

            def do_POST(self):
                body = self.read()
                if self.path == "/api/auth/login":
                    ok = body["id"] in site.pins and site.pins[body["id"]] == body["pin"]
                    return self.reply(200 if ok else 401, cookie=f"tok-{body['id']}" if ok else None)
                if self.path == "/api/auth/choose-pin":
                    if body["id"] in site.blocked or body["pin"] != body["pinConfirm"]:
                        return self.reply(409)
                    site.pins[body["id"]] = body["pin"]
                    return self.reply(200, cookie=f"tok-{body['id']}")
                if self.path == "/api/events":
                    user = self.user()
                    if not user:
                        return self.reply(202, {"accepted": 0, "rejected": [{"reason": "pas de session"}]})
                    allowed = site.consents.get(user, False)
                    n = len(body["events"])
                    site.accepted += n if allowed else 0
                    site.rejected += 0 if allowed else n
                    return self.reply(202, {"accepted": n if allowed else 0,
                                            "rejected": [] if allowed else [{"reason": "consentement absent"}] * n})
                self.reply(404)

            def do_PUT(self):
                user = self.user()
                body = self.read()
                if not user or self.path != "/api/me/consents":
                    return self.reply(401)
                site.consents[user] = body["personalization"] is True
                return self.reply(200, {"decided": True, **body})

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def close(self):
        self.server.shutdown()


def test_villagers_sign_in_consent_then_all_their_events_are_accepted(data):
    site = FakeSite()
    events, _ = generate(data, 15, seed=9, villagers=5)
    summary = post_as_villagers(events, site.url)
    site.close()
    users = {e["user_id"] for e in events}
    assert summary["villagers_ready"] == len(users) <= 5 and summary["villagers_skipped"] == 0
    assert set(site.consents) == users and all(site.consents.values())
    assert summary["accepted"] == len(events) and summary["rejected"] == 0
    assert all(len(pin) == 4 and pin.isdigit() for pin in site.pins.values())


def test_a_villager_who_cannot_sign_in_is_skipped_without_stopping_the_others(data):
    events, _ = generate(data, 15, seed=9, villagers=5)
    victim = events[0]["user_id"]
    site = FakeSite(blocked=[victim])
    summary = post_as_villagers(events, site.url)
    site.close()
    assert summary["villagers_skipped"] == 1 and summary["skipped_events"] == sum(e["user_id"] == victim for e in events)
    assert summary["accepted"] == len(events) - summary["skipped_events"]


def test_pins_are_never_trivial_for_any_villager(data):
    for user in data["users"]:
        pin = pin_for(user)
        assert len(pin) == 4 and len(set(pin)) > 1 and pin not in "0123456789" and pin not in "9876543210"


def test_simulation_is_limited_to_the_requested_number_of_villagers(data):
    events, _ = generate(data, 40, seed=10, villagers=4)
    assert len({e["user_id"] for e in events}) <= 4
