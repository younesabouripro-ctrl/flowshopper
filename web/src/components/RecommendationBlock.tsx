import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchRecommendations } from '../lib/api';
import { useCart } from '../lib/cart';
import { useConsent } from '../lib/consent';
import { useLive } from '../lib/live';
import { shortName } from '../lib/format';
import { track, trackFeature } from '../lib/tracking';
import type { RecoFeature, Recommendations } from '../lib/types';
import { AddToCartButton } from './AddToCartButton';
import { PriceTag } from './PriceTag';
import { ProductVisual } from './ProductVisual';

/** Titres affichés, en français courant (CONTRACT.md §5). */
export const RECO_TITLES: Record<RecoFeature, string> = {
  popular: 'Populaire sur l’île',
  usual: 'Vos produits habituels',
  buy_again: 'N’oubliez pas…',
  similar: 'Vous aimerez aussi',
  picked_for_you: 'Sélectionnés pour vous',
  cold_start: 'Pour bien commencer',
};

type Props = {
  feature: RecoFeature;
  /** « replace » : « Remplacer par… » pour un produit en rupture (feature similar). */
  mode?: 'replace';
  /** Affiche « Tout ajouter au panier » (panier habituel). */
  addAll?: boolean;
  productId?: string;
  k?: number;
  /** Ne rien afficher si le serveur a dû passer à « Pour bien commencer » (évite deux blocs identiques). */
  hideOnFallback?: boolean;
};

/**
 * Bloc de recommandations : chaque produit montre la raison du service, telle quelle.
 * Si le service est lent, en panne ou n'a rien à proposer, le bloc n'apparaît pas : la page reste utilisable.
 */
export function RecommendationBlock({ feature, mode, addAll = false, productId, k = 4, hideOnFallback = false }: Props) {
  const [data, setData] = useState<Recommendations | null>(null);
  const [status, setStatus] = useState('');
  const [adding, setAdding] = useState(false);
  const titleId = useId();
  const { addMany } = useCart();
  // Juste après la connexion, le choix de consentement est d'abord recopié sur le compte : on l'attend,
  // sinon le serveur répondrait sans personnalisation.
  const { ready } = useConsent();

  // Temps réel : on recharge quand les suggestions du villageois sont périmées (préférences, commande),
  // quand un produit affiché passe en rupture, et après une coupure de la connexion (messages manqués).
  const [reload, setReload] = useState(0);
  const again = () => setReload((n) => n + 1);
  useLive('recommendations:stale', (d) => {
    if ((d.features as string[] | undefined)?.includes(data?.feature ?? feature)) again();
  });
  useLive('stock:updated', (d) => {
    if (Number(d.stock) <= 0 && data?.items.some((i) => i.product.id === d.product_id)) again();
  });
  useLive('resync', again);
  const identity = `${feature}|${productId}|${mode}|${k}`;
  const shownFor = useRef('');

  useEffect(() => {
    if (!ready) return;
    const ctrl = new AbortController();
    // Un autre bloc (autre produit…) : on efface ; un simple rechargement garde l'ancien contenu jusqu'au nouveau.
    if (shownFor.current !== identity) setData(null);
    shownFor.current = identity;
    fetchRecommendations(feature, { k, productId, mode }, ctrl.signal)
      .then((d) => {
        const shown = hideOnFallback && d.fallback ? { ...d, items: [] } : d;
        setData(shown);
        // Un « recommendation_shown » par affichage, avec les produits dans l'ordre montré.
        if (shown.items.length > 0) {
          track('recommendation_shown', { feature: shown.feature, product_ids: shown.items.map((i) => i.product.id) });
        }
      })
      .catch(() => setData(null)); // le serveur répond toujours ; une erreur réseau masque simplement le bloc
    return () => ctrl.abort();
  }, [feature, productId, k, hideOnFallback, mode, ready, reload]);

  if (!data || data.items.length === 0) return null;
  const served = data.feature;
  const title = mode === 'replace' && served === 'similar' ? 'Remplacer par…' : RECO_TITLES[served];

  async function addEverything() {
    if (!data) return;
    setAdding(true);
    try {
      const items = data.items.map((i) => ({ productId: i.product.id, name: shortName(i.product.name, i.product.brand) }));
      const { added, skipped } = await addMany(items, 'usual_basket');
      trackFeature('usual_basket_add_all');
      setStatus(
        `${added} produit${added > 1 ? 's' : ''} ajouté${added > 1 ? 's' : ''} au panier.` +
          (skipped.length ? ` Indisponible : ${skipped.join(', ')}.` : ''),
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Ajout impossible.');
    } finally {
      setAdding(false);
    }
  }

  function dismiss(productId: string, position: number, name: string) {
    track('recommendation_dismissed', { feature: served, product_id: productId, position });
    setData((d) => (d ? { ...d, items: d.items.filter((i) => i.product.id !== productId) } : d));
    setStatus(`${name} retiré des suggestions.`);
  }

  return (
    <section className="reco" aria-labelledby={titleId}>
      <div className="reco-head">
        <h2 id={titleId} className="reco-title">
          {title}
        </h2>
        {addAll && served === 'usual' && (
          <button type="button" className="add-to-cart reco-add-all" onClick={addEverything} disabled={adding}>
            {adding ? 'Ajout…' : `Tout ajouter au panier (${data.items.length})`}
          </button>
        )}
      </div>
      <ul className="reco-list">
        {data.items.map(({ product, reason }, index) => {
          const name = shortName(product.name, product.brand);
          const position = index + 1;
          return (
            <li key={product.id} className="reco-card">
              <ProductVisual product={product} />
              <div className="reco-body">
                <h3 className="reco-name">
                  <Link
                    to={`/produit/${product.id}`}
                    onClick={() => {
                      track('recommendation_clicked', { feature: served, product_id: product.id, position });
                      if (mode === 'replace') trackFeature('replace_by');
                    }}
                  >
                    {name}
                  </Link>
                </h3>
                {/* La raison est lue avec le produit : elle explique pourquoi on le propose. */}
                <p className="reco-reason">{reason}</p>
                <PriceTag bells={product.priceBells} />
                <AddToCartButton product={product} source="recommendation" />
                <button type="button" className="link-button reco-dismiss" onClick={() => dismiss(product.id, position, name)}>
                  Pas intéressé<span className="visually-hidden"> par {name}</span>
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="visually-hidden" role="status">
        {status}
      </p>
    </section>
  );
}
