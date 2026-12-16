import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ProductVisual } from '../components/ProductVisual';
import { RecommendationBlock } from '../components/RecommendationBlock';
import { useConsent } from '../lib/consent';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';
import { browser, fetchBudget, startCheckout } from '../lib/api';
import { BudgetSection, budgetStatus } from './BudgetSection';
import { SharedCartPanel } from './SharedCartPanel';
import type { SharedCart } from '../lib/types';
import { formatBells, plural, shortName } from '../lib/format';
import { getSessionId } from '../lib/tracking';
import { useOnline } from '../lib/offline';

/** Page /panier : quantités, retrait, total, puis paiement par Stripe (mode test). */
export function CartPage() {
  const { account } = useAuth();
  const { cart, setQuantity, remove, clear, pendingCount } = useCart();
  const online = useOnline();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  // Aide au budget : null = pas de budget ; undefined = pas encore chargé.
  const [budget, setBudget] = useState<number | null | undefined>(undefined);
  // Panier partagé : un invité ne paie pas, le créateur si.
  const [shared, setShared] = useState<SharedCart | null>(null);
  useEffect(() => {
    if (account?.role !== 'villager') return;
    const ctrl = new AbortController();
    fetchBudget(ctrl.signal)
      .then((b) => setBudget(b.budgetBells))
      .catch(() => setBudget(null));
    return () => ctrl.abort();
  }, [account]);

  useEffect(() => {
    document.title = 'Mon panier · Flowshopper';
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action impossible.');
    } finally {
      setBusy(false);
    }
  }

  // Passage à la caisse : le serveur vérifie le stock et ouvre la page de paiement Stripe (même onglet).
  async function pay() {
    setPaying(true);
    setError(null);
    try {
      const { url } = await startCheckout(getSessionId());
      browser.goTo(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Le paiement n’a pas pu démarrer.');
      setPaying(false);
    }
  }

  if (account === undefined || (account && account.role === 'villager' && cart === null)) {
    return <p aria-live="polite">Chargement du panier…</p>;
  }
  if (!account || account.role !== 'villager') {
    return (
      <div className="empty-state">
        <h1>Mon panier</h1>
        <p>{account ? 'Le panier est réservé aux villageois.' : 'Connectez-vous pour remplir votre panier.'}</p>
        {!account && (
          <Link to="/connexion" className="button-link inline">
            Se connecter
          </Link>
        )}
      </div>
    );
  }

  const c = cart!;
  if (c.lines.length === 0) {
    return (
      <>
        {/* Même structure que le panier rempli (une div, puis le bloc habituel) : le bloc n'est pas recréé au premier ajout. */}
        <div>
          <div className="empty-state">
            <h1>Mon panier</h1>
            <p>{shared?.role === 'member' ? `Le panier partagé de ${shared.owner} est vide.` : 'Votre panier est vide.'}</p>
            <Link to="/" className="button-link inline">
              Voir les rayons
            </Link>
          </div>
          <SharedCartPanel onChange={setShared} />
        </div>
        {/* Même place dans les deux cas (panier vide ou non) : le bloc et son message restent après « Tout ajouter ». */}
        <div className="cart-usual">
          <UsualBasket />
        </div>
      </>
    );
  }

  return (
    <>
      <div>
        <div className="page-head">
          <h1>{shared?.role === 'member' ? `Panier partagé de ${shared.owner}` : 'Mon panier'}</h1>
        </div>
        <SharedCartPanel onChange={setShared} />

        {error && (
          <p role="alert" className="form-error cart-error">
            {error}
          </p>
        )}

        <div className="cart-layout">
          <ul className="order-lines" aria-label="Produits du panier">
            {c.lines.map(({ product, quantity, lineTotalBells, addedBy }) => {
              const name = shortName(product.name, product.brand);
              const max = Math.min(product.stock, 99);
              return (
                <li key={product.id} className="order-line cart-line">
                  <ProductVisual product={product} size="thumb" />
                  <div className="order-line-main">
                    <p className="card-brand">{product.brand}</p>
                    <Link to={`/produit/${product.id}`} className="order-line-name">
                      {name}
                    </Link>
                    <p className="unit-price">{formatBells(product.priceBells)} l’unité</p>
                    {shared && (
                      <p className="cart-added-by">
                        Ajouté par{' '}
                        {addedBy ? (addedBy === account.id ? 'vous' : addedBy) : shared.owner === account.id ? 'vous' : shared.owner}
                      </p>
                    )}
                    <div className="cart-controls">
                      <div className="stepper" role="group" aria-label={`Quantité de ${name}`}>
                        <button
                          type="button"
                          aria-label={`Retirer un ${name}`}
                          disabled={busy}
                          onClick={() => run(() => setQuantity(product.id, quantity - 1))}
                        >
                          −
                        </button>
                        <span className="stepper-value" aria-live="off">
                          {quantity}
                        </span>
                        <button
                          type="button"
                          aria-label={`Ajouter un ${name}`}
                          disabled={busy || quantity >= max}
                          onClick={() => run(() => setQuantity(product.id, quantity + 1))}
                        >
                          +
                        </button>
                      </div>
                      <button type="button" className="link-button" disabled={busy} onClick={() => run(() => remove(product.id))}>
                        Retirer<span className="visually-hidden"> {name}</span>
                      </button>
                    </div>
                    {quantity >= max && max < 99 && <p className="cart-note">Plus que {max} en stock.</p>}
                  </div>
                  <p className="order-line-total">{formatBells(lineTotalBells)}</p>
                </li>
              );
            })}
          </ul>

          <aside className="cart-summary" aria-labelledby="recap">
            <h2 id="recap">Récapitulatif</h2>
            <p className="cart-summary-row">
              <span>{plural(c.itemCount, 'article', 'articles')}</span>
              <strong>{formatBells(c.totalBells)}</strong>
            </p>
            {budget != null && (
              <p className={`budget-summary${c.totalBells > budget ? ' budget-status-over' : ''}`}>
                {budgetStatus(budget, c.totalBells)} {c.totalBells > budget && <a href="#budget">Voir les produits moins chers</a>}
              </p>
            )}
            {shared?.role === 'member' ? (
              <p className="shared-pay-note">{shared.owner} paiera ce panier partagé : c’est son panier, et la commande sera à son nom.</p>
            ) : (
              <>
                <button
                  type="button"
                  className="pay-button"
                  disabled={busy || paying || !online || pendingCount > 0}
                  aria-describedby="paiement-note"
                  onClick={pay}
                >
                  {paying ? 'Ouverture du paiement…' : `Payer ${formatBells(c.totalBells)}`}
                </button>
                <p id="paiement-note" className="table-note">
                  {!online
                    ? 'Hors ligne : le paiement reviendra avec la connexion (il passe par Stripe).'
                    : pendingCount > 0
                      ? 'Envoi des changements faits hors ligne…'
                      : 'Paiement sur la page sécurisée de Stripe, en mode test : aucune vraie carte n’est débitée (1 clochette = 1 centime d’euro).'}
                </p>
              </>
            )}
            <button type="button" className="button-quiet" disabled={busy || paying} onClick={() => run(clear)}>
              Vider le panier
            </button>
          </aside>
        </div>
        {budget !== undefined && <BudgetSection budget={budget} onBudgetChange={setBudget} />}
      </div>
      <div className="cart-usual">
        <UsualBasket />
      </div>
    </>
  );
}

/** « Vos produits habituels » avec « Tout ajouter au panier » (profil Gulliver). Rien pour un nouveau villageois. */
function UsualBasket() {
  const { choice } = useConsent();
  // Les produits habituels viennent de l'historique : seulement avec le consentement à la personnalisation.
  if (!choice?.personalization) return null;
  return <RecommendationBlock feature="usual" addAll k={6} hideOnFallback />;
}
