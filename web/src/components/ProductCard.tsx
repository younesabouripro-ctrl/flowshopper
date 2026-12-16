import { Link } from 'react-router-dom';
import { formatSize, formatUnitPrice, shortName, stockStatus } from '../lib/format';
import type { Product } from '../lib/types';
import { AddToCartButton } from './AddToCartButton';
import { PriceTag } from './PriceTag';
import { ProductVisual } from './ProductVisual';

/** Carte du catalogue : visuel, nom, marque et contenance, prix, ajout au panier. Le détail (Nutri-Score, labels) est sur la fiche. */
export function ProductCard({ product }: { product: Product }) {
  const stock = stockStatus(product.stock);
  return (
    <article className="card" aria-labelledby={`title-${product.id}`}>
      <ProductVisual product={product} />
      <div className="card-body">
        {/* Le lien couvre toute la carte (voir .card-title a::after) : une seule cible, un seul arrêt au clavier. */}
        <h2 id={`title-${product.id}`} className="card-title">
          <Link to={`/produit/${product.id}`}>{shortName(product.name, product.brand)}</Link>
        </h2>
        <p className="card-sub">
          {product.brand}, {formatSize(product.size, product.unit)}
        </p>
        {stock.tone !== 'ok' && <p className={`stock stock-${stock.tone}`}>{stock.text}</p>}
        <PriceTag bells={product.priceBells} unitPrice={formatUnitPrice(product.unitPriceBells, product.unitPriceBasis)} />
        <AddToCartButton product={product} source="catalog" />
      </div>
    </article>
  );
}
