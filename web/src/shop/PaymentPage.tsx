import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { cancelPayment, fetchPayment } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatBells, plural } from '../lib/format';
import { useLive } from '../lib/live';
import type { Payment, PaymentStatus } from '../lib/types';

/** Au-delà de `slowMs`, la page explique quoi faire si la confirmation de Stripe tarde (raccourci dans les tests). */
export const paymentTiming = { slowMs: 30_000 };

const TITLES: Record<PaymentStatus, string> = {
  pending: 'Paiement en cours de vérification',
  paid: 'Commande confirmée',
  cancelled: 'Paiement annulé',
  failed: 'Le paiement n’a pas abouti',
  refunded: 'Paiement remboursé',
  refund_failed: 'Paiement à rembourser',
};

/** Phrase courte annoncée aux lecteurs d'écran quand l'état change pendant que la page est ouverte. */
const announce = (p: Payment) => (p.status === 'paid' ? `Commande confirmée : ${p.orderId}.` : `${TITLES[p.status]}.`);

/**
 * Page de retour de Stripe (/paiement/:id, ou ?annule=1 si le villageois a cliqué « Retour »).
 * Elle n'affiche jamais une commande confirmée d'elle-même : elle attend que le serveur ait reçu le webhook,
 * et passe à « Commande confirmée » en direct (WebSocket), sans recharger.
 */
export function PaymentPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const cancelRequested = params.get('annule') === '1';
  const { account } = useAuth();
  const [payment, setPayment] = useState<Payment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [liveMessage, setLiveMessage] = useState('');
  const shown = useRef<PaymentStatus | null>(null);

  const show = useCallback((p: Payment) => {
    // Un changement d'état pendant que la page est ouverte est annoncé ; le premier affichage, non (le titre suffit).
    if (shown.current && shown.current !== p.status) setLiveMessage(announce(p));
    shown.current = p.status;
    setPayment(p);
  }, []);

  const load = useCallback(() => {
    fetchPayment(id)
      .then(show)
      .catch((err: Error) => setError(err.message));
  }, [id, show]);

  useEffect(() => {
    if (account?.role !== 'villager') return;
    // « Retour » depuis Stripe : on ferme la page de paiement pour qu'elle ne puisse plus être payée.
    if (cancelRequested) cancelPayment(id).then(show).catch((err: Error) => setError(err.message));
    else load();
  }, [account, id, cancelRequested, load, show]);

  useLive('payment:updated', (d) => {
    if (d.payment_id === id) load();
  });
  useLive('resync', () => {
    if (account?.role === 'villager') load();
  });

  useEffect(() => {
    if (payment?.status !== 'pending') return;
    const timer = setTimeout(() => setSlow(true), paymentTiming.slowMs);
    return () => clearTimeout(timer);
  }, [payment?.status]);

  useEffect(() => {
    document.title = `${payment ? TITLES[payment.status] : 'Paiement'} · Flowshopper`;
  }, [payment]);

  if (account === undefined) return <p aria-live="polite">Chargement…</p>;
  if (!account || account.role !== 'villager') {
    return (
      <div className="empty-state">
        <h1>Paiement</h1>
        <p>Connectez-vous pour voir l’état de votre paiement.</p>
        <Link to="/connexion" className="button-link inline">
          Se connecter
        </Link>
      </div>
    );
  }

  return (
    <div className="payment-page">
      <p role="status" className="visually-hidden">
        {liveMessage}
      </p>
      {error && !payment && (
        <>
          <h1>Paiement</h1>
          <p role="alert" className="error">
            {error}
          </p>
          <Link to="/panier" className="button-link inline">
            Retour au panier
          </Link>
        </>
      )}
      {!payment && !error && <p aria-live="polite">{cancelRequested ? 'Annulation du paiement…' : 'Vérification du paiement…'}</p>}
      {payment && <PaymentResult payment={payment} slow={slow} />}
    </div>
  );
}

function PaymentResult({ payment: p, slow }: { payment: Payment; slow: boolean }) {
  const amount = `${formatBells(p.totalBells)} (${plural(p.itemCount, 'article', 'articles')})`;
  const cartIntact = 'Votre panier est intact.';

  return (
    <section className={`payment-result payment-${p.status}`} aria-labelledby="payment-title">
      <h1 id="payment-title">{TITLES[p.status]}</h1>
      {p.status === 'pending' && (
        <>
          <p className="payment-waiting">
            <span className="payment-dots" aria-hidden="true" />
            Stripe a pris en compte votre paiement de {amount}. Votre commande sera confirmée dès que Stripe nous l’aura signalé, en
            général en quelques secondes. Cette page se met à jour toute seule.
          </p>
          {slow && (
            <p className="payment-slow">
              Toujours pas de confirmation. Vous pouvez fermer cette page : si le paiement a été accepté, la commande sera confirmée dès que
              Stripe nous préviendra, et elle apparaîtra dans <Link to="/mes-commandes">Mes commandes</Link>. Vous ne serez pas débité
              deux fois.
            </p>
          )}
        </>
      )}
      {p.status === 'paid' && (
        <>
          <p>
            Votre commande <strong>{p.orderId}</strong> de {amount} est confirmée. Merci !
          </p>
          <div className="payment-actions">
            <Link to={`/mes-commandes/${p.orderId}`} className="button-link inline">
              Voir ma commande
            </Link>
            <Link to="/" className="button-link inline payment-secondary">
              Continuer mes courses
            </Link>
          </div>
        </>
      )}
      {p.status === 'cancelled' && (
        <>
          <p>Aucun montant n’a été débité. {cartIntact}</p>
          <Link to="/panier" className="button-link inline">
            Retour au panier
          </Link>
        </>
      )}
      {p.status === 'failed' && (
        <>
          <p>
            {p.failure ?? 'Stripe n’a pas validé le paiement.'} Aucune commande n’a été créée. {cartIntact}
          </p>
          <Link to="/panier" className="button-link inline">
            Retour au panier
          </Link>
        </>
      )}
      {p.status === 'refunded' && (
        <>
          <p>
            {p.failure} Votre paiement a été remboursé et aucune commande n’a été créée. {cartIntact}
          </p>
          <Link to="/panier" className="button-link inline">
            Retour au panier
          </Link>
        </>
      )}
      {p.status === 'refund_failed' && (
        <>
          <p>
            {p.failure} Aucune commande n’a été créée. Le remboursement n’a pas encore pu être fait : l’équipe de Nook le voit dans son
            espace et s’en occupe.
          </p>
          <Link to="/panier" className="button-link inline">
            Retour au panier
          </Link>
        </>
      )}
    </section>
  );
}
