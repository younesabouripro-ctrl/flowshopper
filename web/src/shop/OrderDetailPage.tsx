import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ProductVisual } from '../components/ProductVisual';
import { ApiError, fetchMyOrder } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatBells, formatDate, plural, shortName } from '../lib/format';
import type { OrderDetail } from '../lib/types';

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; order: OrderDetail };

/** Détail d'une commande passée : produits, quantités, total. */
export function OrderDetailPage() {
  const { id = '' } = useParams();
  const { account } = useAuth();
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    if (!account) return;
    const ctrl = new AbortController();
    setState({ status: 'loading' });
    fetchMyOrder(id, ctrl.signal)
      .then((order) => {
        setState({ status: 'ready', order });
        document.title = `Commande du ${formatDate(order.date)} · Flowshopper`;
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') return;
        const message = err instanceof ApiError && err.status === 404 ? 'Cette commande est introuvable.' : err.message;
        setState({ status: 'error', message });
      });
    return () => ctrl.abort();
  }, [account, id]);

  if (account === undefined) return <p aria-live="polite">Chargement…</p>;
  if (account === null) {
    return (
      <div className="empty-state">
        <h1>Commande</h1>
        <p>Connectez-vous pour voir cette commande.</p>
        <Link to="/connexion" className="button-link inline">
          Se connecter
        </Link>
      </div>
    );
  }
  if (state.status === 'loading') return <p aria-live="polite">Chargement de la commande…</p>;
  if (state.status === 'error') {
    return (
      <div role="alert" className="error">
        <h1>Commande introuvable</h1>
        <p>{state.message}</p>
        <Link to="/mes-commandes">Retour à mes commandes</Link>
      </div>
    );
  }

  const o = state.order;
  return (
    <>
      <nav aria-label="Fil d’Ariane" className="breadcrumb">
        <Link to="/mes-commandes">Mes commandes</Link> <span aria-hidden="true">›</span> <span>{o.id}</span>
      </nav>
      <div className="page-head">
        <h1>Commande du {formatDate(o.date)}</h1>
      </div>
      <p className="status-line">
        {o.number}
        <sup>e</sup> commande : {plural(o.itemCount, 'article', 'articles')}, {plural(o.lineCount, 'produit', 'produits')}, total{' '}
        <strong>{formatBells(o.totalBells)}</strong>
      </p>

      <ul className="order-lines" aria-label="Produits de la commande">
        {o.lines.map(({ product, quantity, lineTotalBells }) => (
          <li key={product.id} className="order-line">
            <ProductVisual product={product} size="thumb" />
            <div className="order-line-main">
              <p className="card-brand">{product.brand}</p>
              <Link to={`/produit/${product.id}`} className="order-line-name">
                {shortName(product.name, product.brand)}
              </Link>
              <p className="unit-price">
                {formatBells(product.priceBells)} × {quantity}
              </p>
            </div>
            <p className="order-line-total">{formatBells(lineTotalBells)}</p>
          </li>
        ))}
      </ul>
      <p className="table-note">Prix actuels du catalogue : l’historique ne garde pas les prix payés.</p>
    </>
  );
}
