import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ConsentSettings } from '../components/ConsentForm';
import { PreferencesForm } from '../components/PreferencesForm';
import { useAuth } from '../lib/auth';

/** Profil du villageois : ses préférences déclarées, modifiables à tout moment. */
export function ProfilePage() {
  const { account } = useAuth();

  useEffect(() => {
    document.title = 'Mon profil · Flowshopper';
  }, []);

  if (account === undefined) return <p aria-live="polite">Chargement…</p>;
  if (!account || account.role !== 'villager') {
    return (
      <div className="empty-state">
        <h1>Mon profil</h1>
        <p>{account ? 'Le profil est réservé aux villageois.' : 'Connectez-vous pour voir votre profil.'}</p>
        {!account && (
          <Link to="/connexion" className="button-link inline">
            Se connecter
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className="profile-page">
      <h1>Mon profil</h1>
      <p className="profile-intro">
        Identifiant : <strong>{account.id}</strong>. Ces préférences servent uniquement à choisir les produits qu’on vous
        propose. Elles ne sont partagées avec notre service de recommandation que si vous acceptez les suggestions
        personnalisées (en bas de page) ; rien n’est deviné à partir de vos achats.
      </p>
      <PreferencesForm submitLabel="Enregistrer mes préférences" />
      <p className="profile-mydata">
        <Link to="/mes-donnees">Mes données</Link> : voir tout ce que nous gardons sur vous, ou effacer votre compte.
      </p>

      <section aria-labelledby="choix-titre" className="privacy-section">
        <h2 id="choix-titre">Vos choix de confidentialité</h2>
        <ConsentSettings />
      </section>
    </div>
  );
}
