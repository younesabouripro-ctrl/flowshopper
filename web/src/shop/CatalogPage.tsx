import { type FormEvent, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Hero } from '../components/Hero';
import { ProductCard } from '../components/ProductCard';
import { RecommendationBlock } from '../components/RecommendationBlock';
import { useAuth } from '../lib/auth';
import { useConsent } from '../lib/consent';
import { useLive } from '../lib/live';
import { fetchCategories, fetchProducts } from '../lib/api';
import { categoryLabel } from '../lib/format';
import { track, trackFeature } from '../lib/tracking';
import type { Category, ProductPage } from '../lib/types';

export const PAGE_SIZE = 24;

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: ProductPage };

export function CatalogPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const category = params.get('categorie') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);

  const [draft, setDraft] = useState(q);
  const [categories, setCategories] = useState<Category[]>([]);
  const [state, setState] = useState<State>({ status: 'loading' });
  const [retry, setRetry] = useState(0);

  useEffect(() => setDraft(q), [q]);

  useEffect(() => {
    const ctrl = new AbortController();
    fetchCategories(ctrl.signal)
      .then(setCategories)
      .catch(() => undefined); // le filtre reste simplement vide
    return () => ctrl.abort();
  }, []);

  // Une recherche attend de savoir si le villageois accepte la personnalisation (tri selon ses habitudes) :
  // juste après la connexion, son choix est d'abord recopié sur son compte.
  const { ready: consentReady } = useConsent();
  const waitForConsent = Boolean(q) && !consentReady;

  useEffect(() => {
    if (waitForConsent) return;
    const ctrl = new AbortController();
    setState({ status: 'loading' });
    fetchProducts({ q, category, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }, ctrl.signal)
      .then((data) => {
        setState({ status: 'ready', data });
        // Une recherche est suivie une fois ses résultats connus : le service a besoin de leur nombre (§4).
        if (q && page === 1) {
          track('search_performed', { query: q, result_count: data.total });
          trackFeature('search');
        }
      })
      .catch((err: Error) => {
        if (err.name !== 'AbortError') setState({ status: 'error', message: err.message });
      });
    return () => ctrl.abort();
  }, [q, category, page, retry, waitForConsent]);

  // Temps réel : une carte affichée passe en rupture (ou revient) sans recharger la page.
  useLive('stock:updated', (d) => {
    setState((s) =>
      s.status === 'ready' && s.data.items.some((p) => p.id === d.product_id)
        ? { status: 'ready', data: { ...s.data, items: s.data.items.map((p) => (p.id === d.product_id ? { ...p, stock: Number(d.stock) } : p)) } }
        : s,
    );
  });

  const update = (next: Record<string, string>) => {
    const merged = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v) merged.set(k, v);
      else merged.delete(k);
    }
    setParams(merged);
  };

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    const query = draft.trim();
    update({ q: query, page: '' });
  };

  const totalPages = state.status === 'ready' ? Math.max(1, Math.ceil(state.data.total / PAGE_SIZE)) : 1;

  return (
    <>
      {!q && !category && page === 1 && (
        <>
          <Hero />
          <HomeRecommendations />
        </>
      )}
      <div className="page-head">
        <h1>{category ? categoryLabel(category) : 'Tous les produits'}</h1>
      </div>

      <form className="filters" role="search" onSubmit={onSearch}>
        <div className="field">
          <label htmlFor="recherche">Rechercher un produit</label>
          <input
            id="recherche"
            type="search"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Ex. : baguette, lait, savon"
          />
        </div>
        <button type="submit">Rechercher</button>
        <div className="field">
          <label htmlFor="categorie">Rayon</label>
          <select id="categorie" value={category} onChange={(e) => update({ categorie: e.target.value, page: '' })}>
            <option value="">Tous les rayons</option>
            {categories.map((c) => (
              <option key={c.name} value={c.name}>
                {categoryLabel(c.name)} ({c.count})
              </option>
            ))}
          </select>
        </div>
      </form>

      <div aria-live="polite" className="status">
        {state.status === 'loading' && <p>Chargement des produits…</p>}
        {state.status === 'ready' && (
          <p>
            {state.data.total === 0
              ? 'Aucun produit ne correspond à votre recherche.'
              : `${state.data.total} produit${state.data.total > 1 ? 's' : ''}, page ${page} sur ${totalPages}` +
                (state.data.reranked ? '. Triés selon vos habitudes d’achat.' : '')}
          </p>
        )}
      </div>

      {state.status === 'error' && (
        <div role="alert" className="error">
          <p>Les produits n’ont pas pu être chargés ({state.message}).</p>
          <button type="button" onClick={() => setRetry((n) => n + 1)}>
            Réessayer
          </button>
        </div>
      )}

      {state.status === 'ready' && state.data.items.length > 0 && (
        <>
          <ul className="grid" aria-label="Produits">
            {state.data.items.map((p) => (
              <li key={p.id}>
                <ProductCard product={p} />
              </li>
            ))}
          </ul>
          <nav className="pagination" aria-label="Pages de résultats">
            <button type="button" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
              Page précédente
            </button>
            <button type="button" disabled={page >= totalPages} onClick={() => update({ page: String(page + 1) })}>
              Page suivante
            </button>
          </nav>
        </>
      )}
    </>
  );
}

/**
 * Recommandations de l'accueil. Villageois : « N'oubliez pas… » puis « Sélectionnés pour vous »
 * (un nouveau villageois voit un seul bloc, « Pour bien commencer »), s'il accepte la personnalisation.
 * Sinon, et pour un visiteur ou l'équipe de Nook : « Populaire sur l'île ».
 */
function HomeRecommendations() {
  const { account } = useAuth();
  const { choice, ready } = useConsent();
  if (account === undefined || (account && !ready)) return null;
  // Sans consentement à la personnalisation : les suggestions générales, comme pour un visiteur.
  if (account?.role === 'villager' && choice?.personalization) {
    return (
      <>
        <RecommendationBlock feature="buy_again" />
        <RecommendationBlock feature="picked_for_you" hideOnFallback />
      </>
    );
  }
  return <RecommendationBlock feature="popular" />;
}
