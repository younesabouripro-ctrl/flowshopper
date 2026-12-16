/** Libellés en français, partagés par « Mes données » et le back-office. */

/** Types d'événements (CONTRACT.md §4), en mots courants. */
export const ACTIONS: Record<string, string> = {
  product_viewed: 'Fiche produit vue',
  search_performed: 'Recherche',
  cart_item_added: 'Ajout au panier',
  cart_item_removed: 'Retrait du panier',
  recommendation_shown: 'Suggestions affichées',
  recommendation_clicked: 'Suggestion ouverte',
  recommendation_dismissed: 'Suggestion écartée',
  feature_used: 'Fonction utilisée',
};

/** Fonctions suivies par les statistiques d'usage (feature_used). */
export const FEATURES: Record<string, string> = {
  usual_basket_add_all: 'Tout ajouter au panier',
  replace_by: 'Remplacer par…',
  search: 'Recherche',
  category_filter: 'Choix d’un rayon',
  preferences_saved: 'Préférences enregistrées',
  budget_set: 'Budget fixé',
  budget_replace: 'Remplacement moins cher (budget)',
};

/** Rôles de l'équipe de Nook. */
export const STAFF_ROLES: Record<string, string> = { manager: 'Gérant', employee: 'Employé' };

/** Sources d'un ajout au panier. */
export const CART_SOURCES: Record<string, string> = {
  catalog: 'Catalogue',
  product_page: 'Fiche produit',
  recommendation: 'Suggestion',
  usual_basket: 'Panier habituel',
  cart: 'Page panier',
};
