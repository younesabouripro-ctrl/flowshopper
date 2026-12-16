import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { type ConsentChoice, useConsent } from '../lib/consent';
import { ConsentForm } from './ConsentForm';

/**
 * Bandeau de première visite, en haut de la page (lu en premier par un lecteur d'écran), sans bloquer la boutique.
 * « Tout accepter » et « Tout refuser » ont la même importance ; tant que rien n'est choisi, rien n'est envoyé.
 */
export function ConsentBanner() {
  const { choice, ready, decide } = useConsent();
  const [custom, setCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const titleId = useId();

  if (!ready || choice !== null) return null;

  async function choose(c: ConsentChoice) {
    setBusy(true);
    setError('');
    try {
      await decide(c);
      // Le bandeau disparaît : le focus va au contenu de la page plutôt que de se perdre.
      document.getElementById('contenu')?.focus({ preventScroll: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enregistrement impossible, réessayez.');
      setBusy(false);
    }
  }

  return (
    <section className="consent-banner" aria-labelledby={titleId}>
      <div className="consent-inner">
        <h2 id={titleId}>Vos données, votre choix</h2>
        <p className="consent-text">
          Nous pouvons retenir ce que vous regardez et achetez ici pour vous rappeler vos produits habituels. Sans votre
          accord, rien n’est retenu : la boutique marche pareil, avec les produits populaires de l’île.
        </p>
        {custom ? (
          <ConsentForm initial={null} submitLabel="Enregistrer mes choix" onSubmit={choose} busy={busy} autoFocus />
        ) : (
          <div className="consent-actions">
            <button type="button" disabled={busy} onClick={() => void choose({ personalization: true, analytics: true })}>
              Tout accepter
            </button>
            <button type="button" disabled={busy} onClick={() => void choose({ personalization: false, analytics: false })}>
              Tout refuser
            </button>
            <button type="button" className="button-quiet" disabled={busy} onClick={() => setCustom(true)}>
              Choisir
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="consent-error">
            {error}
          </p>
        )}
        <p className="consent-more">
          Vous pourrez changer d’avis à tout moment : <Link to="/confidentialite">Vos données et vos choix</Link>.
        </p>
      </div>
    </section>
  );
}
