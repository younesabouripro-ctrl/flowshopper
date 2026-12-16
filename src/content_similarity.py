"""Similarité content-based entre produits, calculée uniquement à partir du catalogue.

Version minimale utilisée par la feature 4 en attendant la feature 3.
"""
import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity


def product_similarity(catalog: pd.DataFrame) -> np.ndarray:
    """Matrice produit × produit (même ordre que le catalogue trié par id)."""
    catalog = catalog.sort_values("id")
    # La catégorie et la sous-catégorie sont répétées pour peser plus que la description
    text = (
        (catalog["category"].fillna("") + " ") * 2
        + (catalog["subcategory"].fillna("") + " ") * 3
        + catalog["name"].fillna("") + " "
        + catalog["description"].fillna("")
    )
    tfidf = TfidfVectorizer(stop_words="english", min_df=2).fit_transform(text)
    sim = cosine_similarity(tfidf)
    np.fill_diagonal(sim, 0)
    return sim
