import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { type CartSource, useCart } from '../lib/cart';
import type { Product } from '../lib/types';

type Props = {
  product: Pick<Product, 'id' | 'name' | 'stock'>;
  source: CartSource;
  quantity?: number;
  size?: 'small' | 'large';
};

/**
 * Bouton « Ajouter au panier ». Rien n'est ajouté sans ce clic (règle du sujet).
 * Rupture : bouton désactivé. Visiteur : lien de connexion sur la fiche produit
 * seulement (pas 20 liens identiques dans le catalogue).
 */
export function AddToCartButton({ product, source, quantity = 1, size = 'small' }: Props) {
  const { account } = useAuth();
  const { cart, add } = useCart();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inCart = cart?.lines.find((l) => l.product.id === product.id)?.quantity ?? 0;
  const className = `add-to-cart add-to-cart-${size}`;

  if (!account || account.role !== 'villager') {
    if (size === 'small' || account) return null;
    return (
      <Link to="/connexion" className={`${className} add-to-cart-login`}>
        Se connecter pour acheter
      </Link>
    );
  }
  if (product.stock <= 0) {
    return (
      <div className="add-to-cart-wrap">
        <button type="button" className={className} disabled>
          Indisponible
        </button>
      </div>
    );
  }

  async function onClick() {
    setBusy(true);
    setError(null);
    try {
      // Produit complet (catalogue, fiche, suggestions) : la ligne peut s'afficher même hors ligne.
      await add(product.id, quantity, source, 'priceBells' in product ? (product as Product) : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ajout impossible.');
    } finally {
      setBusy(false);
    }
  }

  // Le texte visible fait partie du nom accessible (WCAG 2.5.3) ; le nom du produit est ajouté pour les lecteurs d'écran.
  return (
    <div className="add-to-cart-wrap">
      <button type="button" className={className} onClick={onClick} disabled={busy}>
        {busy ? 'Ajout…' : 'Ajouter au panier'}
        <span className="visually-hidden"> : {product.name}</span>
      </button>
      {inCart > 0 && <p className="in-cart-note">{inCart} dans le panier</p>}
      {error && (
        <p role="alert" className="add-to-cart-error">
          {error}
        </p>
      )}
    </div>
  );
}
