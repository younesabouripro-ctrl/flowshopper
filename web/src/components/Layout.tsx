import type { ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';
import { useConsent } from '../lib/consent';
import { trackFeature } from '../lib/tracking';
import { ConsentBanner } from './ConsentBanner';
import { categoryLabel } from '../lib/format';
import { OfflineBanner } from './OfflineBanner';

const RAYONS = ['Food', 'Beverages', 'Household', 'Personal Care', 'Baby', 'Pet'];

function CartLink() {
  const { cart } = useCart();
  const n = cart?.itemCount ?? 0;
  return (
    <Link to="/panier" className="cart-link">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" width="20" height="20">
        <path
          d="M3 4h2l2.4 10.2a1.5 1.5 0 0 0 1.5 1.1h8.2a1.5 1.5 0 0 0 1.4-1L20.5 8H7"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="10" cy="19.5" r="1.5" fill="currentColor" />
        <circle cx="17" cy="19.5" r="1.5" fill="currentColor" />
      </svg>
      <span className="cart-link-text">Panier</span> <span className="cart-count">{n}</span>
      <span className="visually-hidden"> article{n > 1 ? 's' : ''}</span>
    </Link>
  );
}

function AccountArea() {
  const { account, logout } = useAuth();
  if (account === undefined) return <div className="account" aria-hidden="true" />;
  if (account === null) {
    return (
      <div className="account">
        <Link to="/connexion" className="account-link">
          Se connecter
        </Link>
      </div>
    );
  }
  return (
    <div className="account">
      {account.role === 'staff' && (
        <Link to="/equipe" className="account-orders">
          Back-office
        </Link>
      )}
      {account.role === 'villager' && (
        <>
          <Link to="/mes-commandes" className="account-orders">
            Mes commandes
          </Link>
          <CartLink />
        </>
      )}
      <p className="account-name">
        <span className="visually-hidden">Connecté : </span>
        {account.role === 'staff' && <span className="account-role">Équipe de Nook</span>}
        {account.role === 'villager' ? (
          <Link to="/mon-profil" className="account-profile">
            <span className="visually-hidden">Mon profil, </span>
            {account.id}
          </Link>
        ) : (
          <strong>{account.id}</strong>
        )}
      </p>
      <button type="button" className="button-quiet" onClick={() => void logout()}>
        Se déconnecter
      </button>
    </div>
  );
}

function LogoMark() {
  return (
    <svg className="logo-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      {/* Une étiquette de prix */}
      <path d="M11 5h15a2 2 0 0 1 2 2v18a2 2 0 0 1-2 2H11l-8-11z" fill="currentColor" />
      <circle cx="10.5" cy="16" r="2.2" fill="#fff" />
    </svg>
  );
}

function CartAnnouncer() {
  const { announcement } = useCart();
  return (
    <p className="visually-hidden" aria-live="polite" role="status">
      {announcement}
    </p>
  );
}

function ConsentAnnouncer() {
  const { announcement } = useConsent();
  return (
    <p className="visually-hidden" aria-live="polite">
      {announcement}
    </p>
  );
}

function FooterLinks() {
  const { account } = useAuth();
  return (
    <ul className="footer-links">
      <li>
        <Link to="/confidentialite">Vos données et vos choix</Link>
      </li>
      {account?.role === 'villager' && (
        <li>
          <Link to="/mes-donnees">Mes données</Link>
        </li>
      )}
    </ul>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const current = pathname === '/' ? (params.get('categorie') ?? '') : null;

  return (
    <>
      <a className="skip-link" href="#contenu">
        Aller au contenu
      </a>
      <ConsentBanner />
      <header className="site-header">
        <div className="header-band">
          <div className="header-inner">
            <Link to="/" className="logo" aria-label="Flowshopper, accueil">
              <LogoMark />
              <span className="logo-word">flowshopper</span>
            </Link>
            <p className="tagline">L’épicerie qui connaît ses villageois</p>
            <AccountArea />
          </div>
        </div>
        <nav className="rayons" aria-label="Rayons">
          <ul>
            <li>
              <Link to="/" aria-current={current === '' ? 'page' : undefined}>
                Tous les rayons
              </Link>
            </li>
            {RAYONS.map((name) => (
              <li key={name}>
                <Link
                  to={`/?categorie=${encodeURIComponent(name)}`}
                  aria-current={current === name ? 'page' : undefined}
                  onClick={() => trackFeature('category_filter')}
                >
                  {categoryLabel(name)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <OfflineBanner />
      <main id="contenu" tabIndex={-1}>
        {children}
      </main>
      <CartAnnouncer />
      <ConsentAnnouncer />
      <footer className="site-footer">
        <div className="footer-inner">
          <p>
            <strong>flowshopper</strong>, l’épicerie de l’île
          </p>
          <p>Prix en clochettes. Paiement en mode test.</p>
          <FooterLinks />
        </div>
      </footer>
    </>
  );
}
