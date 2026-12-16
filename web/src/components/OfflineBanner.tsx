import { useEffect, useRef, useState } from 'react';
import { useCart } from '../lib/cart';
import { useOnline } from '../lib/offline';

/**
 * Mode hors ligne (bonus) : dit clairement ce qui marche sans connexion, et quand elle revient.
 * Zone role="status" toujours présente (vide en ligne) : le changement est annoncé sans déplacer le focus.
 */
export function OfflineBanner() {
  const online = useOnline();
  const { pendingCount } = useCart();
  const [back, setBack] = useState(false);
  const wasOnline = useRef(online);

  useEffect(() => {
    if (!wasOnline.current && online) {
      setBack(true);
      const timer = setTimeout(() => setBack(false), 8000);
      wasOnline.current = online;
      return () => clearTimeout(timer);
    }
    wasOnline.current = online;
    setBack(false);
  }, [online]);

  return (
    <div role="status" className={online && !back ? 'offline-banner-empty' : `offline-banner${online ? ' offline-back' : ''}`}>
      {!online && (
        <p>
          <strong>Vous êtes hors ligne.</strong> Les pages déjà consultées restent disponibles, et vous pouvez modifier votre panier :
          les changements seront envoyés au retour de la connexion. Le paiement demande une connexion.
          {pendingCount > 0 && ` ${pendingCount} changement${pendingCount > 1 ? 's' : ''} du panier en attente.`}
        </p>
      )}
      {online && back && (
        <p>
          <strong>Connexion revenue.</strong>
        </p>
      )}
    </div>
  );
}
