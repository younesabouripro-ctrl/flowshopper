import { Link, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { AuthProvider } from './lib/auth';
import { CartProvider } from './lib/cart';
import { ConsentProvider } from './lib/consent';
import { LiveProvider } from './lib/live';
import { CartPage } from './shop/CartPage';
import { CatalogPage } from './shop/CatalogPage';
import { BackofficePage } from './backoffice/BackofficePage';
import { MyDataPage } from './shop/MyDataPage';
import { PrivacyPage } from './shop/PrivacyPage';
import { ProfilePage } from './shop/ProfilePage';
import { WelcomePage } from './shop/WelcomePage';
import { LoginPage } from './shop/LoginPage';
import { OrderDetailPage } from './shop/OrderDetailPage';
import { OrdersPage } from './shop/OrdersPage';
import { PaymentPage } from './shop/PaymentPage';
import { ProductDetailPage } from './shop/ProductDetailPage';
import { SignupPage } from './shop/SignupPage';

export function App() {
  return (
    <AuthProvider>
      <ConsentProvider>
      <LiveProvider>
      <CartProvider>
      <Layout>
      <Routes>
        <Route path="/" element={<CatalogPage />} />
        <Route path="/produit/:id" element={<ProductDetailPage />} />
        <Route path="/connexion" element={<LoginPage />} />
        <Route path="/inscription" element={<SignupPage />} />
        <Route path="/panier" element={<CartPage />} />
        <Route path="/bienvenue" element={<WelcomePage />} />
        <Route path="/mon-profil" element={<ProfilePage />} />
        <Route path="/confidentialite" element={<PrivacyPage />} />
        <Route path="/mes-donnees" element={<MyDataPage />} />
        <Route path="/equipe/*" element={<BackofficePage />} />
        <Route path="/mes-commandes" element={<OrdersPage />} />
        <Route path="/mes-commandes/:id" element={<OrderDetailPage />} />
        <Route path="/paiement/:id" element={<PaymentPage />} />
        <Route
          path="*"
          element={
            <>
              <h1>Page introuvable</h1>
              <Link to="/">Retour aux rayons</Link>
            </>
          }
        />
      </Routes>
      </Layout>
      </CartProvider>
      </LiveProvider>
      </ConsentProvider>
    </AuthProvider>
  );
}
