"""Point d'entrée des features 1 (Populaire et habituels), 2 (Buy it again) et 4 (Picked for you) pour l'API.

Chaque recommandation est filtrée selon les allergènes et régimes déclarés par le
villageois, puis accompagnée d'une raison compréhensible. Les modèles sont
entraînés une seule fois, au premier appel.
"""
import threading
from dataclasses import dataclass, asdict
from functools import lru_cache

import re

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics.pairwise import cosine_similarity

from src.buy_again.build_dataset import FEATURES, build_examples, make_train_test
from src.content_similarity import product_similarity
from src.data_loader import load_catalog, load_orders, load_users
from src.picked_for_you.hybrid import score_hybrid
from src.picked_for_you.model import build_matrix
from src.cold_start.scores import cold_start_scores, favorite_mask, history_weights, popularity_vector
from src.trending.scores import popularity, usual_scores

BUY_AGAIN_MIN_PROBA = 0.5  # choisi sur la validation (src/buy_again/evaluate.py)
EDIBLE_CATEGORIES = {"Food", "Beverages", "Baby"}
DIET_LABELS = {"vegan": {"vegan"}, "vegetarian": {"vegetarian", "vegan"}, "gluten_free": {"gluten_free"}}


class RecommendationError(Exception):
    """Échec explicite, avec une raison exploitable par l'API."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


@dataclass
class Recommendation:
    product_id: str
    name: str
    score: float
    reason: str


def _split(value) -> set:
    return set(value.split("|")) if isinstance(value, str) and value else set()


@lru_cache(maxsize=1)
def _data():
    orders = load_orders()
    catalog = load_catalog().sort_values("id").reset_index(drop=True)
    users = load_users().set_index("user_id")
    return orders, catalog, users


# --------------------------------------------------------------------------- données reçues du site
# Contrat §4 et §6 : préférences déclarées, effacements et commandes passées sur le site.
# Gardées en mémoire : le site conserve ses propres copies et renvoie ses préférences en attente.

PREFERENCE_OVERRIDES: dict[str, dict[str, list[str]]] = {}  # PUT /villagers/{id}/preferences
ERASED: set[str] = set()  # DELETE /villagers/{id} : l'historique fourni de ces villageois est ignoré
LIVE_ORDERS: list[dict] = []  # événements order_placed, au format de flowshopper_orders.csv
_live_lock = threading.Lock()
PREFERENCE_KEYS = ("declared_diets", "declared_allergens", "favorite_categories")


def preferences(user_id: str | None) -> dict[str, list[str]]:
    """Préférences déclarées : celles reçues du site, sinon celles de flowshopper_users.csv."""
    if not user_id:
        return {key: [] for key in PREFERENCE_KEYS}
    if user_id in PREFERENCE_OVERRIDES:
        return PREFERENCE_OVERRIDES[user_id]
    _, _, users = _data()
    if user_id in ERASED or user_id not in users.index:
        return {key: [] for key in PREFERENCE_KEYS}
    row = users.loc[user_id]
    return {key: sorted(_split(row[key])) for key in PREFERENCE_KEYS}


def _profile(user_id: str) -> tuple[set, set]:
    prefs = preferences(user_id)
    return set(prefs["declared_allergens"]), set(prefs["declared_diets"])


def set_preferences(user_id: str, prefs: dict[str, list[str]]) -> None:
    PREFERENCE_OVERRIDES[user_id] = {key: list(prefs.get(key, [])) for key in PREFERENCE_KEYS}


def erase_villager(user_id: str) -> None:
    """Droit à l'effacement : préférences, commandes reçues et historique fourni sont oubliés."""
    with _live_lock:
        PREFERENCE_OVERRIDES.pop(user_id, None)
        LIVE_ORDERS[:] = [line for line in LIVE_ORDERS if line["user_id"] != user_id]
        ERASED.add(user_id)


def add_order(user_id: str, order_id: str, order_date, lines: list[dict]) -> bool:
    """Ajoute une commande passée sur le site à l'historique. False si elle était déjà connue."""
    with _live_lock:
        if any(line["order_id"] == order_id for line in LIVE_ORDERS):
            return False  # le site peut renvoyer un lot : une commande ne compte qu'une fois
        previous = _history_lines(user_id)
        number = int(previous["order_number"].max()) + 1 if len(previous) else 1
        date = pd.Timestamp(order_date)
        date = (date.tz_convert(None) if date.tzinfo else date).normalize()
        for line in lines:
            LIVE_ORDERS.append({"order_id": order_id, "user_id": user_id, "order_number": number,
                                "order_date": date, "product_id": line["product_id"],
                                "quantity": line["quantity"]})
    return True


STOCK_OVERRIDES: dict[str, int] = {}  # mis à jour par PUT /stock/{id} (contrat §6)


def set_stock(product_id: str, stock: int) -> None:
    STOCK_OVERRIDES[product_id] = stock


def in_stock(product: pd.Series) -> bool:
    return STOCK_OVERRIDES.get(product["id"], product["stock"]) > 0


def is_allowed(product: pd.Series, allergens: set, diets: set) -> bool:
    """Un champ allergènes vide est inconnu, donc jamais considéré comme sûr.
    Un produit en rupture n'est jamais proposé."""
    if not in_stock(product):
        return False
    if allergens:
        if pd.isna(product["allergens"]) or _split(product["allergens"]) & allergens:
            return False
    if diets and product["category"] in EDIBLE_CATEGORIES:
        labels = _split(product["labels"])
        if any(not (DIET_LABELS.get(d, {d}) & labels) for d in diets):
            return False
    return True


def _history_lines(user_id: str) -> pd.DataFrame:
    """Historique fourni (sauf effacement) plus les commandes reçues du site."""
    orders, _, _ = _data()
    history = orders.iloc[0:0] if user_id in ERASED else orders[orders["user_id"] == user_id]
    live = [line for line in LIVE_ORDERS if line["user_id"] == user_id]
    if live:
        history = pd.concat([history, pd.DataFrame(live)], ignore_index=True)
    return history


def _history(user_id: str) -> pd.DataFrame:
    history = _history_lines(user_id)
    if history.empty:
        raise RecommendationError("no_history", f"Aucun historique d'achat pour {user_id}.")
    return history


@lru_cache(maxsize=1)
def _buy_again_model() -> HistGradientBoostingClassifier:
    orders, _, _ = _data()
    train, _ = make_train_test(orders)
    model = HistGradientBoostingClassifier(max_iter=300, learning_rate=0.05, random_state=42)
    return model.fit(train[FEATURES], train["label"])


def _buy_again_reason(row: pd.Series) -> str:
    if row["up_mean_interval"] > 0 and row["overdue_ratio"] >= 1:
        return (f"Vous l'achetez environ tous les {round(row['up_mean_interval'])} jours, "
                f"dernier achat il y a {row['days_since_last']} jours.")
    return f"Présent dans {row['up_n_orders']} de vos {row['u_n_orders']} commandes."


def buy_again(user_id: str, k: int = 5) -> list[dict]:
    """Produits déjà achetés susceptibles d'être dans la prochaine commande."""
    history = _history(user_id)
    _, catalog, _ = _data()

    # La prochaine commande est supposée arriver au rythme habituel du villageois
    dates = history.drop_duplicates("order_id")["order_date"].sort_values()
    gap = dates.diff().mean() if len(dates) > 1 else pd.Timedelta(days=7)
    target = pd.DataFrame({"user_id": [user_id], "order_date": [dates.iloc[-1] + gap], "product_id": [None]})

    examples = build_examples(history, target)
    examples["score"] = _buy_again_model().predict_proba(examples[FEATURES])[:, 1]
    examples = examples[examples["score"] >= BUY_AGAIN_MIN_PROBA]
    examples = examples.merge(catalog, left_on="product_id", right_on="id")

    allergens, diets = _profile(user_id)
    if examples.empty:  # rien d'assez sûr : se taire, ce n'est pas une erreur
        return []
    mask = [is_allowed(row, allergens, diets) for _, row in examples.iterrows()]
    allowed = examples[mask]
    top = allowed.nlargest(k, "score")
    return [asdict(Recommendation(r.product_id, r["name"], round(float(r.score), 3), _buy_again_reason(r)))
            for _, r in top.iterrows()]


@lru_cache(maxsize=1)
def _picked_for_you_model():
    orders, catalog, _ = _data()
    users = sorted(orders["user_id"].unique())
    items = list(catalog["id"])
    R = build_matrix(orders, users, items)
    scores = score_hybrid(R, product_similarity(catalog))
    item_sim = cosine_similarity(R.astype(float).log1p().T)
    np.fill_diagonal(item_sim, 0)
    return {u: i for i, u in enumerate(users)}, R, scores, item_sim


def _generic_name(product: pd.Series) -> str:
    """Nom du produit sans la marque : « Coral Bay Plain tofu 400 g » -> « plain tofu 400 g »."""
    name, brand = str(product["name"]), str(product["brand"])
    name = (name[len(brand):] if name.startswith(brand) else name).strip().lower()
    # Retire aussi la taille finale : « rolled oats 1 kg » et « rolled oats 500 g » -> « rolled oats »
    return re.sub(r"\s+(pack of \d+|\d+([.,]\d+)?\s*\S+)$", "", name)


def picked_for_you(user_id: str, k: int = 5) -> list[dict]:
    """Produits jamais achetés par le villageois, susceptibles de lui plaire."""
    _history(user_id)
    _, catalog, _ = _data()
    u_idx, R, scores, item_sim = _picked_for_you_model()
    if user_id not in u_idx or user_id in ERASED:  # modèle entraîné au démarrage, sans ce villageois
        raise RecommendationError("no_history", f"Pas encore assez d'historique pour {user_id}.")

    row = scores[u_idx[user_id]].copy()
    bought = R[u_idx[user_id]].indices
    row[bought] = -np.inf
    # Le même produit sous une autre marque n'est pas une découverte
    bought_names = {_generic_name(catalog.iloc[b]) for b in bought}

    allergens, diets = _profile(user_id)
    results = []
    for j in np.argsort(-row):
        if len(results) == k or not np.isfinite(row[j]):
            break
        product = catalog.iloc[j]
        if not is_allowed(product, allergens, diets):
            continue
        if _generic_name(product) in bought_names:
            continue
        # Raison : le produit déjà acheté le plus souvent associé à celui-ci
        anchor = catalog.iloc[bought[np.argmax(item_sim[j, bought])]]["name"]
        reason = f"Les villageois qui achètent « {anchor} » achètent aussi ce produit."
        results.append(asdict(Recommendation(product["id"], product["name"], round(float(row[j]), 3), reason)))
    return results


# --------------------------------------------------------------------------- feature 1
# Choix mesurés dans reports/trending_usual.md (protocole commun, src/evaluation.py).

POPULAR_METHOD = "buyers"  # villageois différents : bat les quantités vendues (gain réel apparié)
USUAL_HALF_LIFE = 5  # une commande vieille de 5 commandes compte moitié moins que la dernière
USUAL_RECENT_WINDOW = 10  # pour la raison : « Dans 8 de vos 10 dernières commandes. »


@lru_cache(maxsize=1)
def _popularity() -> pd.Series:
    orders, _, _ = _data()
    return popularity(orders, POPULAR_METHOD)


def popular(user_id: str | None = None, k: int = 5, category: str | None = None) -> list[dict]:
    """« Populaire sur l'île » : les produits achetés par le plus de villageois différents.

    Non personnalisé : la même liste pour tous, aussi pour qui refuse la personnalisation.
    `user_id` ne sert qu'à respecter ses allergènes et régimes déclarés (sécurité).
    `category` filtre par rayon (`Food`) ou sous-rayon (`Bakery`).
    """
    orders, catalog, _ = _data()
    products = catalog.set_index("id", drop=False)
    if category is not None:
        in_aisle = (products["category"] == category) | (products["subcategory"] == category)
        if not in_aisle.any():
            raise RecommendationError("invalid_parameter", f"Rayon inconnu : {category}.")
        products = products[in_aisle]

    allergens, diets = _profile(user_id) if user_id else (set(), set())
    n_villagers = orders["user_id"].nunique()
    reason = ("Un des favoris de ce rayon : acheté par {n} villageois." if category
              else "Acheté par {n} villageois de l'île.")
    results = []
    for product_id, n_buyers in _popularity().items():
        if len(results) == k:
            break
        if product_id not in products.index or not is_allowed(products.loc[product_id], allergens, diets):
            continue
        results.append(asdict(Recommendation(
            product_id, products.loc[product_id, "name"], round(n_buyers / n_villagers, 3),
            reason.format(n=n_buyers))))
    return results


def _usual_reason(row: pd.Series) -> str:
    if row["n_recent"] == 0:
        return f"Dans {row['n_orders']} de vos {row['total_orders']} commandes."
    if row["recent_window"] == 1:
        return "Dans votre dernière commande."
    if row["n_recent"] == row["recent_window"]:
        return f"Dans chacune de vos {row['recent_window']} dernières commandes."
    return f"Dans {row['n_recent']} de vos {row['recent_window']} dernières commandes."


def usual(user_id: str, k: int = 5) -> list[dict]:
    """« Vos produits habituels » : ce que le villageois achète souvent, surtout ces derniers temps."""
    history = _history(user_id)
    _, catalog, _ = _data()
    table = usual_scores(history, "decay", n=USUAL_RECENT_WINDOW, half_life=USUAL_HALF_LIFE)
    table = table.sort_values(["score", "product_id"], ascending=[False, True])
    # Score entre 0 et 1 : part du poids de toutes ses commandes (1 = dans chacune d'elles)
    n_orders = int(table["total_orders"].iloc[0]) if len(table) else 0
    max_weight = float((0.5 ** (np.arange(n_orders) / USUAL_HALF_LIFE)).sum()) or 1.0
    products = catalog.set_index("id", drop=False)

    allergens, diets = _profile(user_id)
    results = []
    for _, row in table.iterrows():
        if len(results) == k:
            break
        if row["product_id"] not in products.index:
            continue
        product = products.loc[row["product_id"]]
        if not is_allowed(product, allergens, diets):
            continue
        score = min(1.0, round(float(row["score"]) / max_weight, 3))
        results.append(asdict(Recommendation(row["product_id"], product["name"], score, _usual_reason(row))))
    return results


# --------------------------------------------------------------------------- feature 5
# Choix mesurés dans reports/cold_start.md (nouveaux villageois simulés, src/cold_start/evaluate.py).

COLD_START_FAV_WEIGHT = 1  # sans commande : les rayons préférés déclarés passent devant
COLD_START_HIST_WEIGHT = 10  # dès la première commande, ce qu'il a acheté passe devant, puis le populaire


@lru_cache(maxsize=1)
def _cold_start_model() -> tuple[np.ndarray, np.ndarray, pd.Series]:
    orders, catalog, _ = _data()
    ids = catalog["id"].to_numpy()
    return ids, popularity_vector(orders, ids), _popularity()


def cold_start(user_id: str, k: int = 5) -> list[dict]:
    """« Pour bien commencer » : pour un villageois qui a peu ou pas de commandes.

    Sans commande : les produits populaires de ses rayons préférés déclarés, puis ceux de l'île.
    Dès sa première commande, ce qu'il a acheté passe devant, puis le populaire : les rayons
    déclarés ne comptent plus, l'historique prédit mieux (reports/cold_start.md).
    Ne répond jamais `no_history` : c'est la liste de repli des autres features.
    """
    _, catalog, _ = _data()
    ids, pop, buyers = _cold_start_model()
    favorites = set(preferences(user_id)["favorite_categories"])
    fav = favorite_mask(catalog, favorites).astype(float)
    history = _history_lines(user_id)
    hist = history_weights(history, ids, USUAL_HALF_LIFE)
    fav_weight = 0 if hist.any() else COLD_START_FAV_WEIGHT
    score = cold_start_scores(pop, fav, hist, fav_weight, COLD_START_HIST_WEIGHT)
    best = 1 + (COLD_START_HIST_WEIGHT if hist.any() else fav_weight)

    usual_rows = {}
    if not history.empty:
        table = usual_scores(history, "decay", n=USUAL_RECENT_WINDOW, half_life=USUAL_HALF_LIFE)
        usual_rows = {row["product_id"]: row for _, row in table.iterrows()}

    allergens, diets = _profile(user_id)
    results = []
    for j in np.argsort(-score, kind="stable"):
        if len(results) == k:
            break
        product = catalog.iloc[j]
        if not is_allowed(product, allergens, diets):
            continue
        n = int(buyers.get(product["id"], 0))
        if product["id"] in usual_rows:
            reason = _usual_reason(usual_rows[product["id"]])
        elif fav[j]:
            aisle = product["subcategory"] if product["subcategory"] in favorites else product["category"]
            reason = f"Acheté par {n} villageois, au rayon « {aisle} » que vous aimez."
        else:
            reason = f"Un des préférés de l'île : acheté par {n} villageois."
        results.append(asdict(Recommendation(product["id"], product["name"],
                                              round(min(1.0, float(score[j]) / best), 3), reason)))
    return results


# --------------------------------------------------------------------------- recherche réordonnée
# Choix mesurés dans reports/rerank.md (recherches simulées, src/rerank/evaluate.py).

RERANK_HIST_WEIGHT = 10  # ce qu'il a déjà acheté passe devant, puis le populaire


def rerank(user_id: str, product_ids: list[str]) -> list[str]:
    """Résultats d'une recherche, du plus probable au moins probable pour ce villageois.

    Renvoie exactement les mêmes identifiants (doublons compris), seulement réordonnés :
      - d'abord ce qu'il a acheté (la commande la plus récente compte le plus), puis le populaire ;
      - sans historique (nouveau, inconnu ou effacé) : le populaire ;
      - les produits contraires à ses allergènes ou régimes déclarés, ou en rupture, passent à la fin ;
      - les identifiants inconnus du catalogue restent à la fin, dans l'ordre reçu ;
      - à égalité, l'ordre reçu du site est gardé.
    """
    _, catalog, _ = _data()
    ids, pop, _ = _cold_start_model()
    hist = history_weights(_history_lines(user_id), ids, USUAL_HALF_LIFE)
    score = cold_start_scores(pop, np.zeros(len(ids)), hist, 0, RERANK_HIST_WEIGHT)
    position = {p: j for j, p in enumerate(ids)}
    allergens, diets = _profile(user_id)

    def key(item: tuple[int, str]) -> tuple:
        rank, product_id = item
        j = position.get(product_id)
        if j is None:
            return (2, 0.0, rank)
        allowed = is_allowed(catalog.iloc[j], allergens, diets)
        return (0 if allowed else 1, -float(score[j]), rank)

    return [product_id for _, product_id in sorted(enumerate(product_ids), key=key)]


if __name__ == "__main__":
    import json
    for name, fn in [("popular", popular), ("usual", usual), ("buy_again", buy_again),
                     ("picked_for_you", picked_for_you), ("cold_start", cold_start)]:
        print(name, json.dumps(fn("V-0001"), ensure_ascii=False, indent=2))
