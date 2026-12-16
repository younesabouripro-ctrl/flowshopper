import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AddToCartButton } from '../components/AddToCartButton';
import { NutriScore } from '../components/NutriScore';
import { PriceTag } from '../components/PriceTag';
import { RecommendationBlock } from '../components/RecommendationBlock';
import { ProductVisual } from '../components/ProductVisual';
import { ApiError, fetchProduct } from '../lib/api';
import {
  categoryLabel,
  describeAllergens,
  formatBells,
  formatSize,
  formatUnitPrice,
  productLabel,
  shortName,
  stockStatus,
} from '../lib/format';
import { useLive } from '../lib/live';
import { track } from '../lib/tracking';
import type { Product } from '../lib/types';

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; product: Product };

const NUTRITION_ROWS: [keyof Product['nutrition'], string, string][] = [
  ['energyKcal', 'Énergie', 'kcal'],
  ['fatG', 'Matières grasses', 'g'],
  ['saturatedFatG', 'dont acides gras saturés', 'g'],
  ['sugarsG', 'Sucres', 'g'],
  ['saltG', 'Sel', 'g'],
  ['proteinG', 'Protéines', 'g'],
  ['fiberG', 'Fibres', 'g'],
];

export function ProductDetailPage() {
  const { id = '' } = useParams();
  const [state, setState] = useState<State>({ status: 'loading' });
  const tracked = useRef<string | null>(null);
  const [liveNote, setLiveNote] = useState('');

  // Temps réel : le stock de la fiche change sans recharger (paiement d'un autre villageois).
  useLive('stock:updated', (d) => {
    if (state.status !== 'ready' || d.product_id !== state.product.id) return;
    const stock = Number(d.stock);
    const before = state.product.stock;
    setState({ status: 'ready', product: { ...state.product, stock } });
    if (before > 0 && stock <= 0) setLiveNote('Ce produit vient de passer en rupture de stock.');
    else if (before <= 0 && stock > 0) setLiveNote('Ce produit est de nouveau en stock.');
  });
  const [refetch, setRefetch] = useState(0);
  useLive('resync', () => setRefetch((n) => n + 1));

  useEffect(() => {
    const ctrl = new AbortController();
    if (refetch === 0) setState({ status: 'loading' });
    fetchProduct(id, ctrl.signal)
      .then((product) => {
        setState({ status: 'ready', product });
        if (tracked.current !== product.id) {
          tracked.current = product.id;
          track('product_viewed', { product_id: product.id });
        }
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') return;
        const message = err instanceof ApiError && err.status === 404 ? 'Ce produit n’existe pas.' : err.message;
        setState({ status: 'error', message });
      });
    return () => ctrl.abort();
  }, [id, refetch]);

  useEffect(() => {
    document.title = state.status === 'ready' ? `${state.product.name} · Flowshopper` : 'Flowshopper';
  }, [state]);

  if (state.status === 'loading') return <p aria-live="polite">Chargement du produit…</p>;
  if (state.status === 'error') {
    return (
      <div role="alert" className="error">
        <h1>Produit introuvable</h1>
        <p>{state.message}</p>
        <Link to="/">Retour aux rayons</Link>
      </div>
    );
  }

  const p = state.product;
  const stock = stockStatus(p.stock);
  const hasNutrition = NUTRITION_ROWS.some(([key]) => p.nutrition[key] !== null);

  return (
    <article className="product-detail">
      <nav aria-label="Fil d’Ariane" className="breadcrumb">
        <Link to="/">Rayons</Link> <span aria-hidden="true">›</span>{' '}
        <Link to={`/?categorie=${encodeURIComponent(p.category)}`}>{categoryLabel(p.category)}</Link>{' '}
        <span aria-hidden="true">›</span> <span>{categoryLabel(p.subcategory)}</span>
      </nav>

      <div className="detail-grid">
        <ProductVisual product={p} size="large" />

        <div className="detail-main">
          <p className="card-brand">{p.brand}</p>
          <h1>{shortName(p.name, p.brand)}</h1>
          <p className="card-size">{formatSize(p.size, p.unit)}</p>

          <div className="buy-box">
            <PriceTag bells={p.priceBells} unitPrice={`soit ${formatUnitPrice(p.unitPriceBells, p.unitPriceBasis)}`} size="large" />
            <p className={`stock stock-${stock.tone}`}>{stock.text}</p>
            <p className="visually-hidden" aria-live="polite">
              {liveNote}
            </p>
            <AddToCartButton product={p} source="product_page" size="large" />
          </div>

          <p className="description">{p.description}</p>

          <section aria-labelledby="infos" className="facts-box">
            <h2 id="infos">Informations</h2>
            <ul className="facts">
              <li>
                <NutriScore value={p.nutriscore} />
              </li>
              <li className={p.allergens === null ? 'allergens-unknown' : undefined}>{describeAllergens(p.allergens)}</li>
              {p.labels.length > 0 && <li>Labels : {p.labels.map(productLabel).join(', ')}</li>}
            </ul>
          </section>
        </div>
      </div>

      {hasNutrition && (
        <section aria-labelledby="nutrition" className="nutrition-box">
          <h2 id="nutrition">Valeurs nutritionnelles</h2>
          <table className="nutrition">
            <caption>Pour 100 g ou 100 ml</caption>
            <thead>
              <tr>
                <th scope="col">Nutriment</th>
                <th scope="col">Quantité</th>
              </tr>
            </thead>
            <tbody>
              {NUTRITION_ROWS.filter(([key]) => p.nutrition[key] !== null).map(([key, label, unit]) => (
                <tr key={key}>
                  <th scope="row">{label}</th>
                  <td>
                    {p.nutrition[key]} {unit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {/* En rupture : « Remplacer par… » ; sinon « Vous aimerez aussi ». */}
      <RecommendationBlock key={p.id} feature="similar" productId={p.id} mode={p.stock <= 0 ? 'replace' : undefined} />
    </article>
  );
}
