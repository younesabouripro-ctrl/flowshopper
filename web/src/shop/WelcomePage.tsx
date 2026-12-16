import { useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PreferencesForm } from '../components/PreferencesForm';
import { useAuth } from '../lib/auth';

/** Première visite d'un nouveau villageois : trois questions facultatives, avant les courses. */
export function WelcomePage() {
  const { account } = useAuth();
  const navigate = useNavigate();
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = 'Bienvenue · Flowshopper';
  }, []);

  // Le titre reçoit le focus une fois le compte chargé (il n'existe pas avant) : le lecteur d'écran part du bon endroit.
  useEffect(() => {
    if (account?.role === 'villager') title.current?.focus();
  }, [account]);

  if (account === undefined) return <p aria-live="polite">Chargement…</p>;
  if (!account || account.role !== 'villager') {
    return (
      <div className="empty-state">
        <h1>Bienvenue</h1>
        <p>Connectez-vous pour choisir vos préférences.</p>
        <Link to="/connexion" className="button-link inline">
          Se connecter
        </Link>
      </div>
    );
  }

  return (
    <div className="profile-page">
      <h1 ref={title} tabIndex={-1}>
        Bienvenue sur l’île, {account.id}
      </h1>
      <p className="profile-intro">
        Trois questions pour vous proposer des produits qui vous conviennent. Tout est facultatif et vous pourrez le changer
        plus tard dans « Mon profil ». Seul ce que vous cochez est partagé avec notre service de recommandation.
      </p>
      <PreferencesForm
        submitLabel="Enregistrer et commencer mes courses"
        onSaved={() => navigate('/')}
        secondary={
          <Link to="/" className="link-button">
            Passer cette étape
          </Link>
        }
      />
    </div>
  );
}
