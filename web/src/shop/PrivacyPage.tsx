import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ConsentSettings } from '../components/ConsentForm';
import { useAuth } from '../lib/auth';

/** Choix de confidentialité, pour tout le monde (visiteur ou villageois), et ce que la boutique garde. */
export function PrivacyPage() {
  const { account } = useAuth();
  useEffect(() => {
    document.title = 'Vos données et vos choix · Flowshopper';
  }, []);

  return (
    <div className="profile-page">
      <h1>Vos données et vos choix</h1>
      <p className="profile-intro">
        Vous décidez de ce que Flowshopper retient. Vous pouvez changer d’avis à tout moment ; si vous retirez votre accord,
        ce qui n’a pas encore été partagé ne le sera jamais.
      </p>

      <section aria-labelledby="choix-titre" className="privacy-section">
        <h2 id="choix-titre">Vos choix</h2>
        <ConsentSettings />
      </section>

      <section aria-labelledby="garde-titre" className="privacy-section">
        <h2 id="garde-titre">Ce que nous gardons dans tous les cas</h2>
        <p>
          Votre identifiant, votre code (jamais en clair), votre panier et vos commandes : sans eux, nous ne pourrions pas
          vous servir. Aucun nom, aucune adresse, aucun e-mail.
        </p>
      </section>

      <section aria-labelledby="partage-titre" className="privacy-section">
        <h2 id="partage-titre">Ce qui est partagé, et avec qui</h2>
        <p>
          Seulement si vous acceptez les suggestions personnalisées : votre identifiant, les produits que vous regardez,
          cherchez et mettez au panier, et les préférences que vous déclarez, avec notre service de recommandation. Les
          statistiques d’usage, elles, restent chez nous.
        </p>
      </section>

      <section aria-labelledby="droits-titre" className="privacy-section">
        <h2 id="droits-titre">Voir ou effacer vos données</h2>
        <p>
          {account?.role === 'villager' ? (
            <>
              Sur <Link to="/mes-donnees">Mes données</Link>, vous voyez tout ce que nous gardons sur vous et vous pouvez effacer
              votre compte, ici et chez notre service de recommandation.
            </>
          ) : (
            <>
              Une fois connecté, la page « Mes données » montre tout ce que nous gardons sur vous et permet d’effacer votre
              compte, ici et chez notre service de recommandation.
            </>
          )}
        </p>
      </section>
    </div>
  );
}
