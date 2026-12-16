"""Simulateur de trafic Flowshopper : de faux villageois qui naviguent, cherchent, ajoutent au
panier et réagissent aux suggestions, pour remplir le back-office et nourrir le service IA.

Chaque événement suit CONTRACT.md §4 et porte "simulated": true : le back-office peut donc
les exclure, et aucune décision produit n'est tirée de ces sessions.

Exemples :
  python -m simulator.simulate --sessions 50 --out events.jsonl        # écrit un fichier
  python -m simulator.simulate --sessions 200 --site http://localhost:3001        # comme de vrais villageois
  python -m simulator.simulate --sessions 200 --post http://localhost:3001/api/events   # lot brut, sans connexion
  python -m simulator.simulate --sessions 20 --reco-url http://localhost:8000 --site ...

Seule la bibliothèque standard est utilisée : rien à installer.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import random
import time
import urllib.error
import urllib.request
import uuid
from http.cookiejar import CookieJar
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

DATA_DIR = Path(os.environ.get("FLOWSHOPPER_DATA", Path(__file__).resolve().parent.parent / "data"))
BATCH_SIZE = 100  # contrat §4 : 100 événements au plus par lot
BATCH_KEY = os.environ.get("SIMULATOR_BATCH_KEY", "events")  # clé JSON qui porte le lot
RECO_TIMEOUT = 0.8  # secondes, comme le site (contrat §5)

# Profils de villageois simulés (voir docs/SIMULATOR.md §2).
PROFILES = {
    "tortimer": dict(pages=(2, 4), p_search=0.2, p_click=0.15, p_dismiss=0.35, p_add=0.4, usual=False),
    "gulliver": dict(pages=(2, 3), p_search=0.05, p_click=0.50, p_dismiss=0.05, p_add=0.9, usual=True),
    "resetti": dict(pages=(0, 0), p_search=0.0, p_click=0.60, p_dismiss=0.05, p_add=1.0, usual=False, max_blocks=1),
    "explorer": dict(pages=(6, 12), p_search=0.6, p_click=0.35, p_dismiss=0.20, p_add=0.5, usual=False),
}
DEFAULT_VILLAGERS = 30  # villageois simulés : à chacun, le site attribue un compte et un PIN
PROFILE_WEIGHTS = {"tortimer": 0.3, "gulliver": 0.25, "resetti": 0.2, "explorer": 0.25}
EVENT_TYPES = {"product_viewed", "search_performed", "cart_item_added", "cart_item_removed", "order_placed",
               "recommendation_shown", "recommendation_clicked", "recommendation_dismissed"}


def load_data(data_dir: Path = DATA_DIR) -> dict:
    """Catalogue, villageois et historique d'achats (CSV fournis)."""
    with open(data_dir / "flowshopper_catalog.csv", newline="", encoding="utf-8") as f:
        catalog = {r["id"]: r for r in csv.DictReader(f)}
    with open(data_dir / "flowshopper_users.csv", newline="", encoding="utf-8") as f:
        users = [r["user_id"] for r in csv.DictReader(f)]
    counts: dict[str, Counter] = defaultdict(Counter)
    with open(data_dir / "flowshopper_orders.csv", newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            counts[r["user_id"]][r["product_id"]] += 1
    popular = [p for p, _ in sum(counts.values(), Counter()).most_common(50)]
    return {"catalog": catalog, "users": users, "history": counts, "popular": popular}


def fetch_recommendations(feature: str, user_id: str, k: int, data: dict, reco_url: str | None,
                          product_id: str | None = None) -> list[str]:
    """Interroge le service de recommandation ; s'il ne répond pas, repli sur les produits populaires
    (comme le site, qui continue sans suggestions)."""
    if reco_url:
        query = f"product_id={product_id}&k={k}" if feature == "similar" else f"user_id={user_id}&k={k}"
        try:
            with urllib.request.urlopen(f"{reco_url}/recommendations/{feature}?{query}", timeout=RECO_TIMEOUT) as r:
                return [i["product_id"] for i in json.load(r)["items"]][:k]
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError, OSError):
            pass
    pool = [p for p in data["popular"] if p != product_id]
    return pool[:k]


class Session:
    """Une visite : produit la liste d'événements d'un villageois simulé."""

    def __init__(self, user_id: str, profile: str, data: dict, rng: random.Random, start: datetime,
                 reco_url: str | None = None, include_orders: bool = False):
        self.user_id, self.profile, self.data, self.rng = user_id, profile, data, rng
        self.cfg = PROFILES[profile]
        self.now, self.reco_url, self.include_orders = start, reco_url, include_orders
        self.session_id = str(uuid.UUID(int=rng.getrandbits(128)))
        self.events: list[dict] = []
        self.cart: dict[str, int] = {}

    def emit(self, type_: str, **fields) -> None:
        self.now += timedelta(seconds=self.rng.uniform(2, 30))
        self.events.append({"type": type_, "session_id": self.session_id,
                            "occurred_at": self.now.strftime("%Y-%m-%dT%H:%M:%SZ"),
                            "user_id": self.user_id, **fields, "simulated": True})

    def add(self, product_id: str, source: str, quantity: int = 1) -> None:
        self.cart[product_id] = self.cart.get(product_id, 0) + quantity
        self.emit("cart_item_added", product_id=product_id, quantity=quantity, source=source)

    def block(self, feature: str, product_id: str | None = None) -> None:
        """Affiche un bloc de suggestions, puis le villageois clique, rejette ou ignore."""
        ids = fetch_recommendations(feature, self.user_id, 5, self.data, self.reco_url, product_id)
        if not ids:
            return
        self.emit("recommendation_shown", feature=feature, product_ids=ids)
        roll = self.rng.random()
        position = min(int(self.rng.expovariate(1.2)), len(ids) - 1)  # on clique surtout en haut de liste
        if roll < self.cfg["p_click"]:
            self.emit("recommendation_clicked", feature=feature, product_id=ids[position], position=position + 1)
            if self.rng.random() < self.cfg["p_add"]:
                self.add(ids[position], "recommendation")
        elif roll < self.cfg["p_click"] + self.cfg["p_dismiss"]:
            self.emit("recommendation_dismissed", feature=feature, product_id=ids[position], position=position + 1)

    def search(self) -> list[str]:
        catalog = self.data["catalog"]
        word = self.rng.choice(catalog[self.rng.choice(list(catalog))]["name"].split()[-3:]).lower()
        hits = [p for p, r in catalog.items() if word in r["name"].lower()]
        self.emit("search_performed", query=word, result_count=len(hits))
        return hits

    def run(self) -> list[dict]:
        history = self.data["history"].get(self.user_id)
        home = ["buy_again", "picked_for_you"] if history else ["cold_start"]
        for feature in home[: self.cfg.get("max_blocks", len(home))]:
            self.block(feature)
        if self.cfg["usual"] and history:  # Gulliver refait son panier habituel
            for product_id, _ in history.most_common(self.rng.randint(3, 8)):
                self.add(product_id, "usual_basket")
        for _ in range(self.rng.randint(*self.cfg["pages"])):
            hits = self.search() if self.rng.random() < self.cfg["p_search"] else []
            product_id = self.rng.choice(hits or list(self.data["catalog"]))
            self.emit("product_viewed", product_id=product_id)
            if self.rng.random() < 0.6:
                self.block("similar", product_id)
            if self.rng.random() < self.cfg["p_add"] * 0.5:
                self.add(product_id, "product_page")
        if self.cart and self.rng.random() < 0.15:  # un regret : retrait d'un produit
            product_id = self.rng.choice(list(self.cart))
            self.emit("cart_item_removed", product_id=product_id, quantity=1)
            self.cart[product_id] -= 1
            if self.cart[product_id] <= 0:
                del self.cart[product_id]
        if self.include_orders and self.cart:
            self.emit("order_placed", order_id="O-SIM-" + self.session_id[:8],
                      lines=[{"product_id": p, "quantity": q} for p, q in self.cart.items()])
        return self.events


def make_invalid(event: dict, rng: random.Random) -> dict:
    """Abîme un événement pour alimenter la vue « Flux de données » (événements rejetés)."""
    bad = dict(event)
    kind = rng.choice(["type", "timestamp", "missing", "payload"])
    if kind == "type":
        bad["type"] = "page_exploded"
    elif kind == "timestamp":
        bad["occurred_at"] = "hier soir"
    elif kind == "missing":
        bad.pop("session_id", None)
    else:
        bad["product_id"] = 42
    return bad


def generate(data: dict, sessions: int, seed: int = 0, reco_url: str | None = None, include_orders: bool = False,
             invalid_rate: float = 0.0, profiles: list[str] | None = None,
             villagers: int | None = None) -> tuple[list[dict], Counter]:
    rng = random.Random(seed)
    pool = rng.sample(data["users"], villagers) if villagers and villagers < len(data["users"]) else data["users"]
    names = profiles or list(PROFILES)
    weights = [PROFILE_WEIGHTS[n] for n in names]
    start = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(minutes=30)
    events, per_profile = [], Counter()
    for _ in range(sessions):
        profile = rng.choices(names, weights)[0]
        user = rng.choice(pool)
        start += timedelta(seconds=rng.randint(5, 60))
        events += Session(user, profile, data, rng, start, reco_url, include_orders).run()
        per_profile[profile] += 1
    events = [make_invalid(e, rng) if rng.random() < invalid_rate else e for e in events]
    return events, per_profile


def post_batches(events: list[dict], url: str, delay_ms: int = 0) -> dict:
    """Envoie les événements par lots de 100 au plus ; compte ce que le site accepte ou rejette."""
    summary = {"sent": 0, "accepted": 0, "rejected": 0, "failed_batches": 0}
    for i in range(0, len(events), BATCH_SIZE):
        batch = events[i:i + BATCH_SIZE]
        request = urllib.request.Request(url, data=json.dumps({BATCH_KEY: batch}).encode(), method="POST",
                                         headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=5) as r:
                body = json.load(r)
            summary["accepted"] += body.get("accepted", 0)
            summary["rejected"] += len(body.get("rejected", []))
        except (urllib.error.URLError, TimeoutError, ValueError, OSError):
            summary["failed_batches"] += 1
        summary["sent"] += len(batch)
        time.sleep(delay_ms / 1000)
    return summary


def pin_for(user_id: str) -> str:
    """PIN à 4 chiffres propre à chaque villageois simulé, jamais « facile » (le site refuse 1234, 1111...)."""
    n = 1000 + (int(user_id.split("-")[1]) * 7919) % 9000
    while len(set(str(n))) == 1 or str(n) in "01234567890" or str(n) in "98765432109":
        n += 17
    return str(n)


def _call(opener, url: str, payload: dict | None, method: str = "POST") -> int:
    """Appelle le site avec les cookies du villageois ; renvoie le code HTTP (0 si injoignable)."""
    request = urllib.request.Request(url, data=json.dumps(payload).encode() if payload is not None else None,
                                     method=method, headers={"Content-Type": "application/json"})
    try:
        with opener.open(request, timeout=5) as response:
            response.read()
            return response.status
    except urllib.error.HTTPError as err:
        return err.code
    except (urllib.error.URLError, TimeoutError, OSError):
        return 0


def open_session(site: str, user_id: str):
    """Connecte un villageois simulé comme le ferait son navigateur : connexion (ou choix du PIN à la
    première connexion), puis consentements. Renvoie une session HTTP avec son cookie, ou None."""
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))
    pin = pin_for(user_id)
    if _call(opener, f"{site}/api/auth/login", {"id": user_id, "pin": pin}) != 200:
        if _call(opener, f"{site}/api/auth/choose-pin", {"id": user_id, "pin": pin, "pinConfirm": pin}) != 200:
            return None  # PIN déjà choisi par quelqu'un d'autre, ou site injoignable
    if _call(opener, f"{site}/api/me/consents", {"personalization": True, "analytics": True}, "PUT") != 200:
        return None
    return opener


def post_as_villagers(events: list[dict], site: str, delay_ms: int = 0) -> dict:
    """Envoie les événements de chaque villageois depuis SA session : le site lit son identifiant et ses
    consentements dans le cookie, comme pour un vrai navigateur."""
    site = site.rstrip("/")
    by_user: dict[str, list[dict]] = defaultdict(list)
    for event in events:
        by_user[event.get("user_id")].append(event)
    summary = {"villagers_ready": 0, "villagers_skipped": 0, "skipped_events": 0,
               "sent": 0, "accepted": 0, "rejected": 0, "failed_batches": 0}
    for user_id, user_events in by_user.items():
        opener = open_session(site, user_id) if isinstance(user_id, str) else None
        if opener is None:
            summary["villagers_skipped"] += 1
            summary["skipped_events"] += len(user_events)
            continue
        summary["villagers_ready"] += 1
        for i in range(0, len(user_events), BATCH_SIZE):
            batch = user_events[i:i + BATCH_SIZE]
            request = urllib.request.Request(f"{site}/api/events", data=json.dumps({BATCH_KEY: batch}).encode(),
                                             method="POST", headers={"Content-Type": "application/json"})
            try:
                with opener.open(request, timeout=5) as response:
                    body = json.load(response)
                summary["accepted"] += body.get("accepted", 0)
                summary["rejected"] += len(body.get("rejected", []))
            except (urllib.error.URLError, TimeoutError, ValueError, OSError):
                summary["failed_batches"] += 1
            summary["sent"] += len(batch)
            time.sleep(delay_ms / 1000)
    return summary


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="Simulateur de trafic Flowshopper")
    p.add_argument("--sessions", type=int, default=20, help="nombre de visites simulées")
    p.add_argument("--seed", type=int, default=0, help="graine : même graine, mêmes visites")
    p.add_argument("--profiles", nargs="+", choices=list(PROFILES), help="limiter à certains profils")
    p.add_argument("--out", type=Path, help="écrire les événements dans ce fichier (une ligne JSON par événement)")
    p.add_argument("--site", metavar="URL", help="envoyer au site comme de vrais villageois : connexion, consentements, "
                   "puis lots (ex. http://localhost:3001)")
    p.add_argument("--post", metavar="URL", help="envoyer un lot brut, sans connexion (ex. http://localhost:3001/api/events)")
    p.add_argument("--villagers", type=int, default=DEFAULT_VILLAGERS,
                   help=f"nombre de villageois simulés, tirés une fois pour toute la session ({DEFAULT_VILLAGERS} par défaut)")
    p.add_argument("--reco-url", default=os.environ.get("RECO_API_URL"), help="service de recommandation (sinon populaires)")
    p.add_argument("--invalid-rate", type=float, default=0.0, help="part d'événements volontairement invalides")
    p.add_argument("--include-orders", action="store_true", help="émettre aussi order_placed (normalement émis par le site)")
    p.add_argument("--delay-ms", type=int, default=200, help="pause entre deux lots")
    args = p.parse_args(argv)
    if not (args.out or args.post or args.site):
        p.error("choisir au moins --out, --site ou --post")

    events, per_profile = generate(load_data(), args.sessions, args.seed, args.reco_url, args.include_orders,
                                   args.invalid_rate, args.profiles, args.villagers)
    print(f"{len(events)} événements, {args.sessions} visites : {dict(per_profile)}")
    if args.out:
        args.out.write_text("\n".join(json.dumps(e, ensure_ascii=False) for e in events) + "\n", encoding="utf-8")
        print(f"écrit dans {args.out}")
    if args.site:
        print("envoi :", post_as_villagers(events, args.site, args.delay_ms))
    if args.post:
        print("envoi :", post_batches(events, args.post, args.delay_ms))


if __name__ == "__main__":
    main()
