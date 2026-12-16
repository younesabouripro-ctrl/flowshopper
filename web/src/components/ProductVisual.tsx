import type { Product } from '../lib/types';
import { productPhoto } from '../lib/photos';
import { pastelFor, productImage } from '../lib/visual';

type Props = { product: Pick<Product, 'name' | 'subcategory' | 'imageUrl'>; size?: 'card' | 'large' | 'thumb' };

/**
 * Dans l'ordre : la photo du produit lui-même (data/images), sinon la photo de son type
 * (web/src/assets/photos), sinon une illustration en relief sur fond pastel.
 * Décoratif : le nom est déjà écrit à côté, le lecteur d'écran l'ignore.
 */
export function ProductVisual({ product, size = 'card' }: Props) {
  const className = `visual visual-${size} ${pastelFor(product.name)}`;
  const photo = product.imageUrl ?? productPhoto(product.name, product.subcategory);
  if (photo) {
    return (
      <div className={className}>
        <img className="visual-photo" src={photo} alt="" loading="lazy" />
      </div>
    );
  }
  return (
    <div className={className} data-testid="product-visual">
      <img className="visual-icon" src={productImage(product.name, product.subcategory)} alt="" loading="lazy" />
    </div>
  );
}
