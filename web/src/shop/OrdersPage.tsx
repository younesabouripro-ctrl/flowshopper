import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { fetchMyOrders } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLive } from '../lib/live';
import { formatBells, formatDate, plural } from '../lib/format';
import type { OrderSummary } from '../lib/types';

export const ORDERS_PAGE_SIZE = 20;

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; total: number; items: OrderSummary[] };

/** Historique des commandes du villageois connecté, la plus récente en premier. */
export function OrdersPage() {
  const { account } = useAuth();
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);
  const [state, setState] = useState<State>({ status: 'loading' });
  // Temps réel : une commande confirmée (webhook de paiement) apparaît sans recharger, même dans un autre onglet.
  const [version, setVersion] = useState(0);
  const [latest, setLatest] = useState<string | null>(null);
  useLive('order:confirmed', (d) => {
    setLatest(String(d.order_id));
    setVersion((v) => v + 1);
  });
  useLive('resync', () => setVersion((v) => v + 1));

  useEffect(() => {
    document.title = 'Mes commandes · Flowshopper';
  }, []);

  useEffect(() => {
    if (!account) return;
    const ctrl = new AbortController();
    // Rechargement en direct : on garde le tableau affiché pendant la mise à jour.
    if (version === 0) setState({ status: 'loading' });
    fetchMyOrders(ORDERS_PAGE_SIZE, (page - 1) * ORDERS_PAGE_SIZE, ctrl.signal)
      .then((data) => setState({ status: 'ready', ...data }))
      .catch((err: Error) => {
        if (err.name !== 'AbortError') setState({ status: 'error', message: err.message });
      });
    return () => ctrl.abort();
  }, [account, page, version]);

  if (account === undefined) return <p aria-live="polite">Chargement…</p>;
  if (account === null) {
    return (
      <div className="empty-state">
        <h1>Mes commandes</h1>
        <p>Connectez-vous pour retrouver vos commandes.</p>
        <Link to="/connexion" className="button-link inline">
          Se connecter
        </Link>
      </div>
    );
  }

  const totalPages = state.status === 'ready' ? Math.max(1, Math.ceil(state.total / ORDERS_PAGE_SIZE)) : 1;

  return (
    <>
      <div className="page-head">
        <h1>Mes commandes</h1>
      </div>

      <div aria-live="polite" className="status">
        {state.status === 'loading' && <p>Chargement de vos commandes…</p>}
        {latest && <p>Nouvelle commande confirmée : {latest}.</p>}
        {state.status === 'ready' && (
          <p>
            {state.total === 0
              ? 'Vous n’avez pas encore passé de commande.'
              : `${plural(state.total, 'commande', 'commandes')}, page ${page} sur ${totalPages}`}
          </p>
        )}
      </div>

      {state.status === 'error' && (
        <p role="alert" className="error">
          Vos commandes n’ont pas pu être chargées ({state.message}).
        </p>
      )}

      {state.status === 'ready' && state.items.length > 0 && (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <caption className="visually-hidden">Mes commandes, la plus récente en premier</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Commande</th>
                  <th scope="col" className="num">
                    Articles
                  </th>
                  <th scope="col" className="num">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {state.items.map((o) => (
                  <tr key={o.id}>
                    <th scope="row">
                      <Link to={`/mes-commandes/${o.id}`}>{formatDate(o.date)}</Link>
                    </th>
                    <td>
                      {o.id} · {o.number}
                      <sup>e</sup> commande
                      {o.id === latest && <strong className="badge-new"> Nouvelle</strong>}
                    </td>
                    <td className="num">{o.itemCount}</td>
                    <td className="num">{formatBells(o.totalBells)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="table-note">Totaux calculés au prix actuel du catalogue.</p>
          <nav className="pagination" aria-label="Pages de commandes">
            <button type="button" disabled={page <= 1} onClick={() => setParams({ page: String(page - 1) })}>
              Page précédente
            </button>
            <button type="button" disabled={page >= totalPages} onClick={() => setParams({ page: String(page + 1) })}>
              Page suivante
            </button>
          </nav>
        </>
      )}
    </>
  );
}
