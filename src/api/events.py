"""Validation des événements envoyés par le site (CONTRACT.md §4).

Mêmes règles que le mock (mocks/reco-api) : un événement invalide est rejeté avec sa
raison, les autres du lot sont acceptés.
"""
from __future__ import annotations

from datetime import datetime

FEATURES = ("popular", "usual", "buy_again", "similar", "picked_for_you", "cold_start")
CART_SOURCES = ("catalog", "product_page", "recommendation", "usual_basket")
MAX_BATCH = 100

EVENT_TYPES = {
    "product_viewed": {"product_id": "string"},
    "search_performed": {"query": "string", "result_count": "integer"},
    "cart_item_added": {"product_id": "string", "quantity": "integer", "source": "source"},
    "cart_item_removed": {"product_id": "string", "quantity": "integer"},
    "order_placed": {"order_id": "string", "lines": "lines"},
    "recommendation_shown": {"feature": "feature", "product_ids": "string[]"},
    "recommendation_clicked": {"feature": "feature", "product_id": "string", "position": "integer"},
    "recommendation_dismissed": {"feature": "feature", "product_id": "string", "position": "integer"},
}


def _integer(v, minimum: int = 0) -> bool:
    return isinstance(v, int) and not isinstance(v, bool) and v >= minimum


def _string(v) -> bool:
    return isinstance(v, str) and v != ""


CHECKS = {
    "string": _string,
    "integer": _integer,
    "source": lambda v: v in CART_SOURCES,
    "feature": lambda v: v in FEATURES,
    "string[]": lambda v: isinstance(v, list) and all(isinstance(x, str) for x in v),
    "lines": lambda v: isinstance(v, list) and len(v) > 0 and all(
        isinstance(line, dict) and _string(line.get("product_id")) and _integer(line.get("quantity"), 1)
        for line in v),
}


def parse_date(value) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def validate_event(event) -> str | None:
    """None si l'événement respecte le contrat, sinon la raison du rejet."""
    if not isinstance(event, dict):
        return "L'événement n'est pas un objet."
    spec = EVENT_TYPES.get(event.get("type")) if isinstance(event.get("type"), str) else None
    if spec is None:
        return f"Type d'événement inconnu : {event.get('type')!r}."
    if not _string(event.get("session_id")):
        return "session_id manquant."
    if parse_date(event.get("occurred_at")) is None:
        return "occurred_at doit être une date ISO 8601."
    if event.get("user_id") is not None and not isinstance(event["user_id"], str):
        return "user_id doit être un texte ou null."
    if "simulated" in event and not isinstance(event["simulated"], bool):
        return "simulated doit être un booléen."
    for field, kind in spec.items():
        if not CHECKS[kind](event.get(field)):
            return f"Champ {field} manquant ou invalide pour {event['type']}."
    return None
