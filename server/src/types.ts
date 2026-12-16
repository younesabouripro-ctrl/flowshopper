// Types partagés par le serveur.

export interface Product {
  id: string;
  name: string;
  brand: string;
  category: string;
  subcategory: string;
  description: string;
  size: number;
  unit: string;
  priceBells: number;
  unitPriceBells: number;
  unitPriceBasis: string;
  labels: string[];
  /** null = champ vide dans le CSV : allergènes NON RENSEIGNÉS (jamais considéré comme sûr). */
  allergens: string[] | null;
  stock: number;
  nutrition: {
    energyKcal: number | null;
    fatG: number | null;
    saturatedFatG: number | null;
    sugarsG: number | null;
    saltG: number | null;
    proteinG: number | null;
    fiberG: number | null;
  };
  nutriscore: string | null;
  /** Photo du produit si un fichier existe dans le dossier des images, sinon null. */
  imageUrl?: string | null;
}

export interface Villager {
  id: string;
  declaredDiets: string[];
  declaredAllergens: string[];
  favoriteCategories: string[];
}

/** Une ligne de l'historique de commandes fourni (flowshopper_orders.csv). */
export interface OrderLine {
  orderId: string;
  villagerId: string;
  orderNumber: number;
  orderDate: string; // AAAA-MM-JJ
  productId: string;
  quantity: number;
}
