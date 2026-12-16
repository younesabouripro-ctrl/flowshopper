"""Service de recommandation de l'équipe AI (CONTRACT.md §4 à §6).

Routes : GET /health, GET /recommendations/{feature}, POST /search/rerank, POST /events,
PUT /villagers/{id}/preferences, DELETE /villagers/{id}, PUT /stock/{id}.

Les modèles se préparent au démarrage, dans un fil à part : en attendant, toutes les routes
répondent 503 `warming_up` (le site réessaie plus tard et affiche la page sans le bloc).
Toute erreur suit le format du contrat : {"error": {"code", "message"}}.

Lancement : python -m src.api (port RECO_API_PORT, 8000 par défaut).
"""
from __future__ import annotations

import json
import logging
import threading
import time
from collections import deque
from contextlib import asynccontextmanager
from importlib import import_module

from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from starlette.exceptions import HTTPException as StarletteHTTPException

from src import recommend as reco
from src.api.events import FEATURES, MAX_BATCH, validate_event
from src.recommend import RecommendationError

CONTRACT_VERSION = "0.1.0"
DEFAULT_K, MAX_K = 5, 20
MAX_REASON = 120  # contrat §5 : la raison est affichée telle quelle
SLOW_MS = 300  # objectif du contrat : au-delà, l'appel est signalé dans les journaux
DIETS = ("vegan", "vegetarian", "gluten_free")
NEED_USER = {"usual", "buy_again", "picked_for_you", "cold_start"}
STATUS = {"invalid_parameter": 400, "no_history": 404, "unknown_product": 404, "unknown_route": 404,
          "internal_error": 500, "warming_up": 503}

log = logging.getLogger("reco-api")


class ApiError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _error(code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status_code=STATUS.get(code, 500))


def _optional(module: str, name: str):
    """Fonction d'un module qui n'est peut-être pas encore dans main (ex. src.similar)."""
    try:
        return getattr(import_module(module), name, None)
    except ImportError:
        return None


def feature_function(feature: str):
    if feature == "similar":
        return _optional("src.similar", "similar")
    return getattr(reco, feature, None)


# --------------------------------------------------------------------------- démarrage

class Warmup:
    """Charge les données et entraîne les modèles une fois, avant le premier appel."""

    def __init__(self):
        self.done = threading.Event()
        self.error: Exception | None = None
        self.seconds: float | None = None

    def run(self) -> None:
        started = time.perf_counter()
        try:
            reco._data()
            reco._popularity()
            reco._buy_again_model()
            reco._picked_for_you_model()
            for module, name in (("src.similar", "_model"), ("src.recommend", "_cold_start_model")):
                prepare = _optional(module, name)
                if prepare:
                    prepare()
        except Exception as exc:  # le service reste joignable et le dit (500 internal_error)
            self.error = exc
            log.exception("Échec de la préparation des modèles")
        finally:
            self.seconds = time.perf_counter() - started
            self.done.set()
            if self.error is None:
                log.info("Modèles prêts en %.1f s", self.seconds)

    def start(self) -> None:
        threading.Thread(target=self.run, name="warmup", daemon=True).start()

    def check(self) -> None:
        if not self.done.is_set():
            raise ApiError("warming_up", "Les modèles sont en cours de préparation, réessayez dans quelques secondes.")
        if self.error is not None:
            raise ApiError("internal_error", "Les modèles n'ont pas pu être préparés : voir les journaux du service.")


# --------------------------------------------------------------------------- paramètres

def parse_k(raw: str | None) -> int:
    if raw is None or raw == "":
        return DEFAULT_K
    if not raw.isdigit() or not 1 <= int(raw) <= MAX_K:
        raise ApiError("invalid_parameter", f"k doit être un entier entre 1 et {MAX_K}.")
    return int(raw)


def require(value: str | None, name: str) -> str:
    if not value:
        raise ApiError("invalid_parameter", f"Le paramètre {name} est obligatoire.")
    return value


async def read_object(request: Request) -> dict:
    raw = await request.body()
    try:
        body = json.loads(raw) if raw else None  # accepte aussi le text/plain de sendBeacon
    except ValueError:
        raise ApiError("invalid_parameter", "Le corps de la requête n'est pas du JSON valide.")
    if not isinstance(body, dict):
        raise ApiError("invalid_parameter", "Le corps doit être un objet JSON.")
    return body


def clean_items(items: list[dict], k: int) -> list[dict]:
    """Filet de sécurité du contrat, quelle que soit la feature : k produits au plus, sans doublon,
    score entre 0 et 1 à 3 décimales, raison de 120 caractères au plus."""
    seen, result = set(), []
    for item in items:
        if item["product_id"] in seen:
            continue
        seen.add(item["product_id"])
        reason = item["reason"] if len(item["reason"]) <= MAX_REASON else item["reason"][:MAX_REASON - 1].rstrip() + "…"
        score = round(min(1.0, max(0.0, float(item["score"]))), 3)
        result.append({"product_id": item["product_id"], "name": item["name"], "score": score, "reason": reason})
        if len(result) == k:
            break
    return result


def validate_preferences(body: dict) -> dict[str, list[str]]:
    prefs = {}
    for key in reco.PREFERENCE_KEYS:
        value = body.get(key) or []
        if not isinstance(value, list) or not all(isinstance(x, str) for x in value):
            raise ApiError("invalid_parameter", f"{key} doit être une liste de textes.")
        prefs[key] = list(dict.fromkeys(value))
    unknown = next((d for d in prefs["declared_diets"] if d not in DIETS), None)
    if unknown:
        raise ApiError("invalid_parameter", f"Régime inconnu : {unknown}. Valeurs : {', '.join(DIETS)}.")
    return prefs


# --------------------------------------------------------------------------- application

def create_app(start_warmup: bool = True) -> FastAPI:
    warmup = Warmup()
    events: deque = deque(maxlen=50_000)  # derniers événements acceptés (mémoire bornée)

    @asynccontextmanager
    async def lifespan(_app):
        if start_warmup:
            warmup.start()
        yield

    app = FastAPI(title="Flowshopper — service de recommandation", version=CONTRACT_VERSION, lifespan=lifespan)
    app.state.warmup = warmup
    app.state.events = events
    app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST", "PUT", "DELETE"],
                       allow_headers=["Content-Type"])

    @app.middleware("http")
    async def contract_headers(request: Request, call_next):
        started = time.perf_counter()
        response = await call_next(request)
        ms = (time.perf_counter() - started) * 1000
        response.headers["X-Contract-Version"] = CONTRACT_VERSION
        response.headers["X-Response-Time-Ms"] = f"{ms:.0f}"
        if ms > SLOW_MS and request.url.path != "/health":
            log.warning("%s %s : %.0f ms (objectif %d ms)", request.method, request.url.path, ms, SLOW_MS)
        return response

    @app.exception_handler(ApiError)
    @app.exception_handler(RecommendationError)
    async def known_error(_request, exc):
        return _error(exc.code, str(exc))

    @app.exception_handler(StarletteHTTPException)
    async def http_error(request: Request, exc: StarletteHTTPException):
        if exc.status_code in (404, 405):
            return _error("unknown_route", f"Route inconnue : {request.method} {request.url.path}.")
        return _error("internal_error", str(exc.detail))

    @app.exception_handler(Exception)
    async def unexpected_error(_request, exc):
        log.exception("Erreur imprévue", exc_info=exc)
        return _error("internal_error", "Erreur imprévue du service de recommandation.")

    # ------------------------------------------------------------------ routes

    @app.get("/health")
    def health():
        if not warmup.done.is_set():
            return JSONResponse({"status": "warming_up"}, status_code=503)
        if warmup.error is not None:
            return JSONResponse({"status": "error"}, status_code=500)
        return {"status": "ok"}

    @app.get("/recommendations/{feature}")
    def recommendations(feature: str, request: Request):
        warmup.check()
        if feature not in FEATURES:
            raise ApiError("invalid_parameter", f"Feature inconnue : {feature}. Valeurs : {', '.join(FEATURES)}.")
        q = request.query_params
        k = parse_k(q.get("k"))
        user_id = q.get("user_id") or None
        if feature in NEED_USER:
            require(user_id, "user_id")
        fn = feature_function(feature)
        if fn is None:
            raise ApiError("internal_error", f"La feature {feature} n'est pas encore disponible dans le service.")

        if feature == "popular":
            items = fn(user_id=user_id, k=k, category=q.get("category") or None)
        elif feature == "similar":
            mode = q.get("mode") or "similar"
            if mode not in ("similar", "replace"):
                raise ApiError("invalid_parameter", "mode doit valoir similar ou replace.")
            items = fn(require(q.get("product_id"), "product_id"), k=k, user_id=user_id, mode=mode)
        else:
            items = fn(user_id, k=k)
        return {"feature": feature, "user_id": user_id, "items": clean_items(items, k)}

    @app.post("/search/rerank")
    async def search_rerank(request: Request):
        warmup.check()
        body = await read_object(request)
        ids, user_id = body.get("product_ids"), body.get("user_id")
        if not isinstance(ids, list) or not all(isinstance(x, str) for x in ids):
            raise ApiError("invalid_parameter", "product_ids doit être une liste de textes.")
        if user_id is not None and not isinstance(user_id, str):
            raise ApiError("invalid_parameter", "user_id doit être un texte ou null.")
        rerank = getattr(reco, "rerank", None)
        if not user_id or rerank is None or len(ids) < 2:
            return {"product_ids": ids}  # rien à personnaliser : l'ordre reçu
        try:
            ranked = await run_in_threadpool(rerank, user_id, ids)
        except RecommendationError as exc:
            if exc.code != "no_history":
                raise
            return {"product_ids": ids}
        if sorted(ranked) != sorted(ids):  # le site ignorerait une liste modifiée : on ne la renvoie jamais
            log.error("rerank a modifié la liste de %s : ordre reçu renvoyé", user_id)
            return {"product_ids": ids}
        return {"product_ids": ranked}

    @app.post("/events", status_code=202)
    async def receive_events(request: Request):
        warmup.check()
        batch = (await read_object(request)).get("events")
        if not isinstance(batch, list):
            raise ApiError("invalid_parameter", "Le corps doit contenir une liste events.")
        if len(batch) > MAX_BATCH:
            raise ApiError("invalid_parameter", f"Lot trop grand : {MAX_BATCH} événements maximum.")
        rejected = []
        for index, event in enumerate(batch):
            reason = validate_event(event)
            if reason:
                rejected.append({"index": index, "reason": reason})
                continue
            events.append(event)
            if event["type"] == "order_placed" and event.get("user_id") and not event.get("simulated"):
                # Une commande du site rejoint l'historique : usual, buy_again et cold_start en tiennent compte.
                # Jamais celles du simulateur (D-30) : elles fausseraient l'historique des vrais villageois.
                await run_in_threadpool(reco.add_order, event["user_id"], event["order_id"],
                                        event["occurred_at"].replace("Z", "+00:00"), event["lines"])
        return JSONResponse({"accepted": len(batch) - len(rejected), "rejected": rejected}, status_code=202)

    @app.put("/villagers/{user_id}/preferences", status_code=204)
    async def put_preferences(user_id: str, request: Request):
        warmup.check()
        reco.set_preferences(user_id, validate_preferences(await read_object(request)))
        return Response(status_code=204)

    @app.delete("/villagers/{user_id}", status_code=204)
    def delete_villager(user_id: str):
        warmup.check()
        reco.erase_villager(user_id)
        kept = [e for e in events if e.get("user_id") != user_id]
        events.clear()
        events.extend(kept)
        return Response(status_code=204)

    @app.put("/stock/{product_id}", status_code=204)
    async def put_stock(product_id: str, request: Request):
        warmup.check()
        _, catalog, _ = reco._data()
        if product_id not in set(catalog["id"]):
            raise ApiError("unknown_product", f"Le produit {product_id} n'existe pas dans le catalogue.")
        stock = (await read_object(request)).get("stock")
        if not isinstance(stock, int) or isinstance(stock, bool) or stock < 0:
            raise ApiError("invalid_parameter", "stock doit être un entier positif ou nul.")
        reco.set_stock(product_id, stock)
        return Response(status_code=204)

    return app


app = create_app()
