import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { emojiImage } from '../lib/visual';

/** Une nature morte de produits frais posés sur des socles. */
const SHELF = ['🥛', '🥖', '🧀', '🍅', '🥐', '🍊'];

/** Bandeau d'accueil, affiché seulement sur la première page du catalogue sans filtre. */
export function Hero() {
  const { account } = useAuth();
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-text">
        <p id="hero-title" className="hero-title">
          Toutes les courses du village, en quelques clics
        </p>
        <p className="hero-sub">Du pain frais au savon, ce qu’il faut pour la semaine, payé en clochettes.</p>
        {account === null && (
          <div className="hero-actions">
            <Link to="/inscription" className="button-cta">
              Créer mon compte
            </Link>
            <Link to="/connexion" className="hero-link">
              J’ai déjà un compte
            </Link>
          </div>
        )}
      </div>
      <div className="hero-art" aria-hidden="true">
        {SHELF.map((emoji, i) => (
          <div key={emoji} className={`hero-item hero-item-${i + 1}`}>
            <img className="hero-object" src={emojiImage(emoji)} alt="" />
            <div className="plinth" />
          </div>
        ))}
      </div>
    </section>
  );
}
